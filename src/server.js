// upload-server — dépôt de vidéos pour le jeu de l'Imitation.
//
// Pourquoi un serveur : une clé R2 ne peut PAS vivre dans un site statique
// (elle serait lisible par tout le monde). Ici, la clé reste côté serveur et on
// ne délivre au navigateur qu'une URL signée, valable quelques minutes, pour UN
// nom de fichier précis. Les octets de la vidéo vont ensuite directement du
// navigateur vers R2 : ils ne transitent jamais par ce service.
//
// Aucune base de données : la vérité c'est le bucket. On le liste pour savoir
// quels `vid_XX` existent et donc quel numéro attribuer.
//
// Endpoints :
//   GET  /health              → état de la config (sans jamais révéler les clés)
//   POST /session  {password} → { ok } : vérifie le mot de passe partagé
//   POST /slot     {password, ext} → { id, key, url, expiresIn } URL signée d'envoi
//   POST /done     {password, id, name} → notifie + renvoie le catalogue à jour
//   GET  /catalogue?password= → { count, json } le videos.json prêt à copier

const http = require('http');
const R2 = require('./r2');

const CONFIG = {
  PORT: process.env.PORT || 8080,
  PASSWORD: process.env.UPLOAD_PASSWORD || '',
  DISCORD_WEBHOOK: process.env.DISCORD_WEBHOOK || '',   // optionnel
  MAX_MB: +process.env.MAX_MB || 80,
  ALLOWED: ['mp4'],                                      // le front construit <id>.mp4
  ORIGIN: process.env.ALLOW_ORIGIN || '*',
};
const cfg = R2.config();

// --- notification (optionnelle) --------------------------------------------
// Un webhook Discord = une URL à coller, zéro compte à configurer. Si la
// variable n'est pas posée, on se contente des logs Render.
async function notify(text) {
  console.log('[upload]', text);
  if (!CONFIG.DISCORD_WEBHOOK) return;
  try {
    await fetch(CONFIG.DISCORD_WEBHOOK, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: text }),
    });
  } catch (e) { console.warn('[upload] webhook KO:', e.message); }
}

// --- helpers HTTP -----------------------------------------------------------
function send(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': CONFIG.ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
  });
}
// Comparaison à temps constant : on ne veut pas qu'on devine le mot de passe
// caractère par caractère en mesurant le temps de réponse.
function passOk(given) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(CONFIG.PASSWORD);
  if (!CONFIG.PASSWORD || a.length !== b.length) return false;
  return require('crypto').timingSafeEqual(a, b);
}

const jsonCatalogue = (list) =>
  '[\n' + list.map((v) => `  { "id": "${v.id}" }`).join(',\n') + '\n]\n';

// --- serveur ----------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 204, {});

  if (url.pathname === '/health') {
    return send(res, 200, {
      ok: true, r2: R2.isConfigured(cfg), passwordSet: !!CONFIG.PASSWORD,
      notify: CONFIG.DISCORD_WEBHOOK ? 'discord' : 'logs', maxMb: CONFIG.MAX_MB,
    });
  }

  if (url.pathname === '/session' && req.method === 'POST') {
    const b = await body(req);
    if (!passOk(b.password)) return send(res, 401, { error: 'mot de passe incorrect' });
    return send(res, 200, { ok: true });
  }

  // Réserve un identifiant et renvoie l'URL signée d'envoi.
  if (url.pathname === '/slot' && req.method === 'POST') {
    const b = await body(req);
    if (!passOk(b.password)) return send(res, 401, { error: 'mot de passe incorrect' });
    if (!R2.isConfigured(cfg)) return send(res, 500, { error: 'R2 non configuré côté serveur' });
    const ext = String(b.ext || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!CONFIG.ALLOWED.includes(ext)) return send(res, 400, { error: 'seul le format .mp4 est accepté' });
    try {
      const keys = await R2.listKeys(cfg);
      const id = R2.nextId(keys);
      const key = `${id}.${ext}`;
      return send(res, 200, { id, key, url: R2.presignPut(cfg, key, 900), expiresIn: 900 });
    } catch (e) {
      console.error('[upload] slot KO:', e.message);
      return send(res, 502, { error: 'bucket injoignable : ' + e.message });
    }
  }

  // L'envoi est fini : on notifie et on renvoie le catalogue à jour.
  if (url.pathname === '/done' && req.method === 'POST') {
    const b = await body(req);
    if (!passOk(b.password)) return send(res, 401, { error: 'mot de passe incorrect' });
    try {
      const keys = await R2.listKeys(cfg);
      const list = R2.catalogueFromKeys(keys);
      const who = String(b.name || 'quelqu\'un').slice(0, 40);
      await notify(`🎬 **${who}** a déposé une vidéo → \`${b.id}\` (catalogue : ${list.length} clips). Pense à mettre à jour videos.json.`);
      return send(res, 200, { count: list.length, json: jsonCatalogue(list) });
    } catch (e) {
      return send(res, 502, { error: 'bucket injoignable : ' + e.message });
    }
  }

  if (url.pathname === '/catalogue') {
    if (!passOk(url.searchParams.get('password'))) return send(res, 401, { error: 'mot de passe incorrect' });
    try {
      const list = R2.catalogueFromKeys(await R2.listKeys(cfg));
      return send(res, 200, { count: list.length, json: jsonCatalogue(list) });
    } catch (e) {
      return send(res, 502, { error: 'bucket injoignable : ' + e.message });
    }
  }

  send(res, 404, { error: 'inconnu' });
});

server.listen(CONFIG.PORT, () => {
  console.log(`upload-server à l'écoute sur :${CONFIG.PORT}`);
  if (!CONFIG.PASSWORD) console.warn('⚠️  UPLOAD_PASSWORD non défini : tous les dépôts seront refusés.');
  if (!R2.isConfigured(cfg)) console.warn('⚠️  R2 non configuré (R2_ACCOUNT_ID / R2_BUCKET / clés).');
});

module.exports = { server, jsonCatalogue, passOk };
