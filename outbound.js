'use strict';

const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const zlib = require('zlib');

function fail(message, code, cause) {
  const e = new Error(message);
  e.code = code;
  if (cause) e.cause = cause;
  return e;
}

function parseProxy(spec) {
  if (!spec) return null;
  const m = /^(socks5h?|http):\/\/(.*)$/i.exec(String(spec).trim());
  if (!m) {
    throw new Error(`DEMIPLANE_PROXY: не понял «${spec}». Допустимо: socks5://host:port или http://host:port`);
  }
  let u;
  try { u = new URL('proxy://' + m[2]); } catch { throw new Error(`DEMIPLANE_PROXY: не получилось разобрать «${spec}».`); }
  const kind = m[1].toLowerCase() === 'http' ? 'http' : 'socks5';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('DEMIPLANE_PROXY: не указан адрес прокси.');
  return {
    kind,
    host,
    port: Number(u.port || (kind === 'http' ? 8080 : 1080)),
    user: decodeURIComponent(u.username),
    pass: decodeURIComponent(u.password),
  };
}

function describeProxy(p) {
  return p ? `${p.kind === 'http' ? 'HTTP CONNECT' : 'SOCKS5'} ${p.host}:${p.port}${p.user ? ' (с логином)' : ''}` : 'напрямую';
}

function makeReader(socket) {
  let buf = Buffer.alloc(0);
  let wake = null;
  let problem = null;
  const poke = () => { if (wake) { const w = wake; wake = null; w(); } };
  const onData = (c) => { buf = Buffer.concat([buf, c]); poke(); };
  const onEnd = () => { problem = problem || fail('прокси закрыл соединение', 'PROXY_CLOSED'); poke(); };
  const onErr = (e) => { problem = fail(`прокси: ${e.code || e.message}`, 'PROXY_IO', e); poke(); };
  socket.on('data', onData);
  socket.on('end', onEnd);
  socket.on('close', onEnd);
  socket.on('error', onErr);

  async function waitFor(check) {
    for (;;) {
      const r = check();
      if (r !== null) return r;
      if (problem) throw problem;
      await new Promise((resolve) => { wake = resolve; });
    }
  }
  const take = (n) => { const out = buf.subarray(0, n); buf = buf.subarray(n); return out; };

  return {
    exactly: (n) => waitFor(() => (buf.length >= n ? take(n) : null)),
    until: (marker, max) => waitFor(() => {
      const i = buf.indexOf(marker);
      if (i >= 0) return take(i + marker.length);
      if (buf.length > max) throw fail('слишком длинный ответ прокси', 'PROXY_PROTOCOL');
      return null;
    }),
    release() {
      socket.off('data', onData);
      socket.off('end', onEnd);
      socket.off('close', onEnd);
      socket.off('error', onErr);
      socket.pause();
      if (buf.length) socket.unshift(buf);
    },
  };
}

const SOCKS_ERRORS = {
  1: 'общий сбой прокси',
  2: 'прокси запретил это соединение',
  3: 'сеть недоступна из прокси',
  4: 'сайт недоступен из прокси',
  5: 'сайт отказал прокси в соединении',
  6: 'истекло время у прокси',
  7: 'прокси не поддерживает команду',
  8: 'прокси не поддерживает такой адрес',
};

async function socks5Handshake(sock, proxy, host, port) {
  const r = makeReader(sock);
  const wantsLogin = Boolean(proxy.user || proxy.pass);
  sock.write(Buffer.from(wantsLogin ? [5, 2, 0, 2] : [5, 1, 0]));
  const [ver, method] = await r.exactly(2);
  if (ver !== 5) throw fail('это не SOCKS5-прокси (ответ не по протоколу)', 'PROXY_PROTOCOL');
  if (method === 0xff) throw fail('SOCKS5-прокси не принял способ входа (нужен логин и пароль?)', 'PROXY_AUTH');
  if (method === 2) {
    const u = Buffer.from(proxy.user);
    const p = Buffer.from(proxy.pass);
    if (u.length > 255 || p.length > 255) throw fail('слишком длинный логин или пароль прокси', 'PROXY_AUTH');
    sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
    const [, status] = await r.exactly(2);
    if (status !== 0) throw fail('SOCKS5-прокси: неверный логин или пароль', 'PROXY_AUTH');
  } else if (method !== 0) {
    throw fail('SOCKS5-прокси выбрал неизвестный способ входа', 'PROXY_PROTOCOL');
  }

  let addr;
  if (net.isIPv4(host)) addr = Buffer.concat([Buffer.from([1]), Buffer.from(host.split('.').map(Number))]);
  else {
    const name = Buffer.from(host);
    if (name.length > 255) throw fail('слишком длинное имя сайта', 'PROXY_PROTOCOL');
    addr = Buffer.concat([Buffer.from([3, name.length]), name]);
  }
  sock.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, Buffer.from([port >> 8, port & 255])]));

  const [, rep, , atyp] = await r.exactly(4);
  if (rep !== 0) throw fail('SOCKS5: ' + (SOCKS_ERRORS[rep] || `код ${rep}`), 'PROXY_REFUSED');
  const addrLen = atyp === 1 ? 4 : atyp === 4 ? 16 : atyp === 3 ? (await r.exactly(1))[0] : -1;
  if (addrLen < 0) throw fail('SOCKS5: непонятный ответ прокси', 'PROXY_PROTOCOL');
  await r.exactly(addrLen + 2);
  r.release();
}

async function httpConnectHandshake(sock, proxy, host, port) {
  const r = makeReader(sock);
  const target = `${host}:${port}`;
  let text = `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n`;
  if (proxy.user || proxy.pass) {
    text += `Proxy-Authorization: Basic ${Buffer.from(`${proxy.user}:${proxy.pass}`).toString('base64')}\r\n`;
  }
  sock.write(text + '\r\n');
  const head = (await r.until('\r\n\r\n', 8192)).toString('latin1');
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(head);
  if (!m) throw fail('это не HTTP-прокси (ответ не по протоколу)', 'PROXY_PROTOCOL');
  if (m[1][0] !== '2') throw fail(`HTTP-прокси ответил ${m[1]}`, m[1] === '407' ? 'PROXY_AUTH' : 'PROXY_REFUSED');
  r.release();
}

async function openTunnel(proxy, host, port, track) {
  const sock = await new Promise((resolve, reject) => {
    const s = net.connect({ host: proxy.host, port: proxy.port });
    track(s);
    s.once('connect', () => resolve(s));
    s.once('error', (e) => reject(fail(`не удалось подключиться к прокси ${proxy.host}:${proxy.port} (${e.code || e.message})`, 'PROXY_CONNECT', e)));
  });
  sock.setNoDelay(true);
  try {
    if (proxy.kind === 'http') await httpConnectHandshake(sock, proxy, host, port);
    else await socks5Handshake(sock, proxy, host, port);
  } catch (e) {
    sock.destroy();
    throw e;
  }
  return sock;
}

function once(url, { proxy, maxBytes, headers, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    if (!isHttps && url.protocol !== 'http:') return reject(fail('допустимы только http и https', 'PROTOCOL'));
    const port = Number(url.port || (isHttps ? 443 : 80));
    const sockets = new Set();
    let req = null;
    let done = false;

    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of sockets) s.destroy();
      if (req) req.destroy();
      if (err) reject(err); else resolve(value);
    };
    const timer = setTimeout(() => finish(fail('время ожидания вышло', 'TIMEOUT')), timeoutMs);

    let agent = false;
    if (proxy) {
      agent = new (isHttps ? https.Agent : http.Agent)();
      agent.createConnection = (_opts, cb) => {
        let called = false;
        const once1 = (err, s) => { if (!called) { called = true; cb(err, s); } };
        openTunnel(proxy, url.hostname, port, (s) => sockets.add(s)).then((sock) => {
          if (!isHttps) return once1(null, sock);
          const secure = tls.connect({ socket: sock, servername: net.isIP(url.hostname) ? undefined : url.hostname });
          sockets.add(secure);
          secure.once('secureConnect', () => once1(null, secure));
          secure.once('error', (e) => once1(fail(`TLS через прокси: ${e.code || e.message}`, 'TLS', e)));
        }, (err) => once1(err));
      };
    }

    req = (isHttps ? https : http).request({
      host: url.hostname,
      port,
      method: 'GET',
      path: url.pathname + url.search,
      agent,
      headers: { ...headers, host: url.host, connection: 'close', 'accept-encoding': 'gzip, deflate, br' },
    }, (res) => {
      const status = res.statusCode;
      if (status < 200 || status >= 300) {
        res.resume();
        return finish(null, { status, headers: res.headers, body: Buffer.alloc(0) });
      }
      let stream = res;
      const enc = String(res.headers['content-encoding'] || 'identity').toLowerCase();
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc !== 'identity') return finish(fail('неизвестное сжатие ответа: ' + enc, 'ENCODING'));

      const chunks = [];
      let total = 0;
      stream.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) return finish(fail('ответ слишком большой', 'TOO_BIG'));
        chunks.push(c);
      });
      stream.on('end', () => finish(null, { status, headers: res.headers, body: Buffer.concat(chunks) }));
      stream.on('error', (e) => finish(e));
      res.on('error', (e) => finish(e));
      res.on('close', () => { if (!res.complete) finish(fail('соединение оборвалось', 'ABORTED')); });
    });
    req.on('error', (e) => finish(e));
    req.end();
  });
}

async function get(urlString, opts = {}) {
  const {
    proxy = null, maxBytes = 8 * 1024 * 1024, timeoutMs = 20000, headers = {},
    allowRedirect = () => false, maxRedirects = 3,
  } = opts;
  const deadline = Date.now() + timeoutMs;
  let url = new URL(urlString);
  for (let hop = 0; ; hop++) {
    const left = deadline - Date.now();
    if (left <= 0) throw fail('время ожидания вышло', 'TIMEOUT');
    const res = await once(url, { proxy, maxBytes, headers, timeoutMs: left });
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      if (hop >= maxRedirects) throw fail('слишком много перенаправлений', 'REDIRECTS');
      const next = new URL(res.headers.location, url);
      if (!allowRedirect(url, next)) throw fail(`перенаправление на ${next.host} не разрешено`, 'REDIRECT_BLOCKED');
      url = next;
      continue;
    }
    return res;
  }
}

module.exports = { parseProxy, describeProxy, get };
