'use strict';
/**
 * In-app update: the app asks the site for updates/win/latest.json, compares
 * versions, downloads the installer to a temp file, verifies its SHA-256 and
 * hands it to the user to run. Nothing is installed silently.
 */
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { URL } = require('url');

const FEEDS = process.env.XT_UPDATE_FEED ? [process.env.XT_UPDATE_FEED] : [
  'https://xtravel.rf.gd/updates/win/latest.json',
  'https://raw.githubusercontent.com/bookhubnet-cpu/xtravel-desktop/main/updates/win/latest.json'
];

function cmp(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return 1; if ((pa[i] || 0) < (pb[i] || 0)) return -1; }
  return 0;
}

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    https.get({ hostname: u.hostname, path: u.pathname + u.search, timeout: 20000, headers: { 'User-Agent': 'XTravelDesktop/1.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
        res.resume(); return resolve(get(new URL(res.headers.location, url).toString(), redirects + 1));
      }
      resolve(res);
    }).on('error', reject);
  });
}

async function readFeed(url) {
  const res = await get(url);
  if (res.statusCode !== 200) throw new Error('feed_' + res.statusCode);
  const chunks = []; for await (const c of res) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function bestFeed() {
  let best = null, lastErr = 'feed_unavailable';
  for (const url of FEEDS) {
    try {
      const f = await readFeed(url);
      if (!best || cmp(String(f.version || '0'), String(best.version || '0')) > 0) best = f;
    } catch (e) { lastErr = e.message; }
  }
  if (!best) throw new Error(lastErr);
  return best;
}

async function check(currentVersion) {
  try {
    const feed = await bestFeed();
    const latest = String(feed.version || '0.0.0');
    const minVersion = String(feed.min_version || '0.0.0');
    const belowMinimum = minVersion !== '0.0.0' && cmp(currentVersion, minVersion) < 0;
    if (cmp(latest, currentVersion) <= 0) {
      return { ok: true, update: null, latest, belowMinimum: false };
    }
    return {
      ok: true,
      belowMinimum,
      update: { version: latest, url: feed.url, sha256: feed.sha256, notes: feed.notes || '', size: feed.size || 0, minVersion }
    };
  } catch (e) { return { ok: false, reason: e.message }; }
}

async function download(info) {
  const res = await get(info.url);
  if (res.statusCode !== 200) throw new Error('download_' + res.statusCode);
  const target = path.join(os.tmpdir(), `XTravel-Setup-${info.version}.exe`);
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(target);
    res.on('data', (c) => hash.update(c));
    res.pipe(out);
    out.on('finish', resolve); out.on('error', reject); res.on('error', reject);
  });
  const got = hash.digest('hex');
  if (info.sha256 && got !== String(info.sha256).toLowerCase()) { try { fs.unlinkSync(target); } catch (e) {} throw new Error('checksum_mismatch'); }
  return target;
}

module.exports = { check, download, FEED };
