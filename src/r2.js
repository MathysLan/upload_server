// Accès R2 (API compatible S3) — signature AWS Signature V4, faite à la main
// avec `crypto`. Zéro dépendance : pas de SDK AWS de 20 Mo pour deux requêtes.
//
// On ne fait que deux choses :
//   · lister le bucket (pour savoir quels vid_XX existent déjà)
//   · fabriquer une URL PUT signée, valable quelques minutes, que le NAVIGATEUR
//     utilise pour envoyer le fichier directement à R2 (les octets ne passent
//     jamais par ce serveur).
//
// La clé secrète ne quitte JAMAIS ce fichier : le front ne reçoit qu'une URL
// signée pour UN nom de fichier précis, et qui expire.

const crypto = require('crypto');

const sha256hex = (v) => crypto.createHash('sha256').update(v).digest('hex');
const hmac = (key, v) => crypto.createHmac('sha256', key).update(v).digest();

// RFC 3986 : S3 attend un encodage strict (l'espace en %20, pas en +).
const uriEncode = (s, keepSlash = false) =>
  encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%2F/g, keepSlash ? '/' : '%2F');

function stamps(now = new Date()) {
  const amz = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');  // 20260101T120000Z
  return { amzDate: amz, dateStamp: amz.slice(0, 8) };
}

function signingKey(secret, dateStamp, region, service) {
  return hmac(hmac(hmac(hmac('AWS4' + secret, dateStamp), region), service), 'aws4_request');
}

// --- config ---------------------------------------------------------------
function config(env = process.env) {
  const accountId = env.R2_ACCOUNT_ID || '';
  return {
    accountId,
    bucket: env.R2_BUCKET || '',
    accessKey: env.R2_ACCESS_KEY_ID || '',
    secretKey: env.R2_SECRET_ACCESS_KEY || '',
    region: env.R2_REGION || 'auto',
    host: env.R2_ENDPOINT_HOST || (accountId ? `${accountId}.r2.cloudflarestorage.com` : ''),
    scheme: env.R2_SCHEME || 'https',    // 'http' uniquement pour tester en local
    publicBase: (env.R2_PUBLIC_BASE || '').replace(/\/$/, ''),   // https://pub-xxx.r2.dev
  };
}
const isConfigured = (c) => !!(c.accountId && c.bucket && c.accessKey && c.secretKey && c.host);

// --- URL présignée (query string) -----------------------------------------
// `method` PUT pour l'envoi, GET pour la lecture/liste.
function presign({ cfg, method, key = '', query = {}, expires = 600, now = new Date() }) {
  const { amzDate, dateStamp } = stamps(now);
  const service = 's3';
  const credentialScope = `${dateStamp}/${cfg.region}/${service}/aws4_request`;
  const canonicalUri = '/' + cfg.bucket + (key ? '/' + uriEncode(key, true) : '');

  const q = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKey}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = Object.keys(q).sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(String(q[k]))}`).join('&');

  const canonicalRequest = [
    method, canonicalUri, canonicalQuery,
    `host:${cfg.host}\n`, 'host', 'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, credentialScope, sha256hex(canonicalRequest),
  ].join('\n');

  const signature = hmac(signingKey(cfg.secretKey, dateStamp, cfg.region, service), stringToSign).toString('hex');
  return `${cfg.scheme || 'https'}://${cfg.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

const presignPut = (cfg, key, expires = 600) => presign({ cfg, method: 'PUT', key, expires });

// --- lister le bucket ------------------------------------------------------
// La VÉRITÉ, c'est le bucket : pas de base de données, pas d'état à maintenir.
// On lit les clés existantes pour savoir quel numéro est libre.
async function listKeys(cfg, fetchImpl = fetch) {
  const url = presign({ cfg, method: 'GET', key: '', query: { 'list-type': '2', 'max-keys': '1000' }, expires: 120 });
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`R2 list HTTP ${res.status}`);
  return parseKeys(await res.text());
}

// Petit parseur : on ne veut que les <Key>. Pas besoin d'un parseur XML complet.
function parseKeys(xml) {
  const out = [];
  const re = /<Key>([^<]+)<\/Key>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

// --- numérotation vid_XX ---------------------------------------------------
const VID_RE = /^vid_(\d+)\.mp4$/i;

// Numéros déjà pris dans le bucket, triés.
function usedNumbers(keys) {
  return keys.map((k) => { const m = VID_RE.exec(k); return m ? parseInt(m[1], 10) : null; })
    .filter((n) => Number.isInteger(n)).sort((a, b) => a - b);
}
// Prochain identifiant libre : on prend le plus grand + 1 (on ne réutilise PAS
// les trous, sinon un ancien lien pourrait pointer sur une nouvelle vidéo).
function nextId(keys) {
  const used = usedNumbers(keys);
  const n = (used.length ? used[used.length - 1] : 0) + 1;
  return 'vid_' + String(n).padStart(2, '0');
}
// Le catalogue tel qu'il doit apparaître dans videos.json (que des ids).
const catalogueFromKeys = (keys) =>
  usedNumbers(keys).map((n) => ({ id: 'vid_' + String(n).padStart(2, '0') }));

module.exports = {
  config, isConfigured, presign, presignPut, listKeys,
  parseKeys, usedNumbers, nextId, catalogueFromKeys, uriEncode, stamps,
};
