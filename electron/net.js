'use strict';
/**
 * HTTP client for the XTravel API.
 * The host sits behind a JS cookie challenge, so a cold request can come back as
 * an HTML page carrying an AES key/iv/ciphertext. We solve it with the same
 * AES-CBC decrypt the page does, keep the cookie, and retry once.
 */
const https = require('https');
const crypto = require('crypto');
const { URL } = require('url');

const DEFAULT_BASE = 'https://xtravel.rf.gd/app-api/v1/index.php';
const cookieJar = new Map();

function solveChallenge(html) {
  const m = /a=toNumbers\("([0-9a-f]+)"\),b=toNumbers\("([0-9a-f]+)"\),c=toNumbers\("([0-9a-f]+)"\)/.exec(html);
  if (!m) return null;
  const [, a, b, c] = m;
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    d.setAutoPadding(false);
    return Buffer.concat([d.update(Buffer.from(c, 'hex')), d.final()]).toString('hex');
  } catch (e) { return null; }
}

function rawRequest(urlStr, method, body, token, cookie) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = body == null ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {
      'User-Agent': 'XTravelDesktop/1.0 (Windows)',
      'Accept': 'application/json',
      'Accept-Language': 'ar,en'
    };
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (cookie) headers['Cookie'] = '__test=' + cookie;
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function call({ params = '', method = 'GET', body = null, token = null, base = DEFAULT_BASE }) {
  const host = new URL(base).hostname;
  const jar = cookieJar.get(host);
  let cookie = jar && Date.now() - jar.at < 6 * 3600 * 1000 ? jar.cookie : null;
  const withParams = (c) => base + (params ? (base.includes('?') ? '&' : '?') + params : '') + (c ? (base.includes('?') || params ? '&' : '?') + 'i=1' : '');
  let res = await rawRequest(withParams(cookie), method, body, token, cookie);
  if (res.body && res.body.includes('toNumbers') && res.body.includes('__test=')) {
    const c = solveChallenge(res.body);
    if (!c) return { status: 0, data: { error: 'challenge_failed', message: 'تعذر الاتصال بالخادم.' } };
    cookieJar.set(host, { cookie: c, at: Date.now() });
    res = await rawRequest(withParams(c), method, body, token, c);
  }
  let data;
  try { data = JSON.parse(res.body); }
  catch (e) { data = { error: 'bad_response', message: 'رد غير متوقع من الخادم.', raw: String(res.body).slice(0, 200) }; }
  return { status: res.status, data };
}


async function fetchBinary(urlStr, token) {
  const host = new URL(urlStr).hostname;
  const jar = cookieJar.get(host);
  let cookie = jar && Date.now() - jar.at < 6 * 3600 * 1000 ? jar.cookie : null;
  const withCookie = (c) => urlStr + (urlStr.includes('?') ? '&' : '?') + 'i=1' + (c ? '&c=' + c.slice(0, 8) : '');
  let res = await rawBinary(withCookie(cookie), token, cookie);
  if (res.status === 200 && res.text && res.text.includes('toNumbers')) {
    const c = solveChallenge(res.text);
    if (c) { cookieJar.set(host, { cookie: c, at: Date.now() }); res = await rawBinary(withCookie(c), token, c); }
  }
  return res;
}

function rawBinary(urlStr, token, cookie) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const headers = { 'User-Agent': 'XTravelDesktop/1.0 (Windows)', 'Accept': 'image/*' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (cookie) headers['Cookie'] = '__test=' + cookie;
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'GET', headers, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, contentType: String(res.headers['content-type'] || ''), body: buf, text: buf.toString('utf8').slice(0, 400) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

module.exports = { call, fetchBinary, DEFAULT_BASE };
