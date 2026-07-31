// Tests unitaires du module R2 : signature, numérotation, catalogue.
const R2 = require('./src/r2');
let f = 0; const check = (l, c) => { console.log((c ? 'PASS' : 'FAIL') + ' - ' + l); if (!c) f++; };

const cfg = {
  accountId: 'acc123', bucket: 'clips', accessKey: 'AKIATEST', secretKey: 'SECRETTEST',
  region: 'auto', host: 'acc123.r2.cloudflarestorage.com', publicBase: 'https://pub-x.r2.dev',
};
const fixed = new Date('2026-07-26T12:00:00Z');

// --- signature --------------------------------------------------------------
const url = R2.presign({ cfg, method: 'PUT', key: 'vid_07.mp4', expires: 900, now: fixed });
check('URL signée : bon hôte et bon chemin', url.startsWith('https://acc123.r2.cloudflarestorage.com/clips/vid_07.mp4?'));
check('URL signée : algorithme AWS4', url.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256'));
check('URL signée : expiration transmise', url.includes('X-Amz-Expires=900'));
check('URL signée : signature présente (64 hex)', /X-Amz-Signature=[0-9a-f]{64}$/.test(url));
check('URL signée : la clé SECRÈTE n\'apparaît jamais', !url.includes(cfg.secretKey));
check('URL signée : identifiant public dans le credential', url.includes('AKIATEST%2F20260726%2Fauto%2Fs3%2Faws4_request'));
// déterminisme + sensibilité à la clé (preuve que la signature dépend bien du secret)
const same = R2.presign({ cfg, method: 'PUT', key: 'vid_07.mp4', expires: 900, now: fixed });
const other = R2.presign({ cfg: { ...cfg, secretKey: 'AUTRE' }, method: 'PUT', key: 'vid_07.mp4', expires: 900, now: fixed });
check('signature déterministe (même entrée = même sortie)', url === same);
check('signature dépend bien de la clé secrète', url !== other);
const gk = R2.presign({ cfg, method: 'PUT', key: 'vid_08.mp4', expires: 900, now: fixed });
check('signature dépend du nom de fichier', gk !== url);

// --- parsing de la liste ----------------------------------------------------
const xml = `<?xml version="1.0"?><ListBucketResult>
  <Contents><Key>vid_01.mp4</Key></Contents>
  <Contents><Key>vid_02.mp4</Key></Contents>
  <Contents><Key>vid_10.mp4</Key></Contents>
  <Contents><Key>autre.txt</Key></Contents>
  <Contents><Key>dossier/vid_99.mp4</Key></Contents>
</ListBucketResult>`;
const keys = R2.parseKeys(xml);
check('liste : toutes les clés extraites', keys.length === 5);
check('numérotation : ignore les fichiers hors convention', R2.usedNumbers(keys).join() === '1,2,10');
check('prochain id : suit le plus grand (pas de trou réutilisé)', R2.nextId(keys) === 'vid_11');
check('prochain id sur bucket vide', R2.nextId([]) === 'vid_01');
check('catalogue : que des ids, dans l\'ordre',
  JSON.stringify(R2.catalogueFromKeys(keys)) === '[{"id":"vid_01"},{"id":"vid_02"},{"id":"vid_10"}]');

// --- config -----------------------------------------------------------------
check('config incomplète = non configuré', !R2.isConfigured({ accountId: 'a' }));
check('config complète = prêt', R2.isConfigured(cfg));
const c = R2.config({ R2_ACCOUNT_ID: 'zz', R2_BUCKET: 'b', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's' });
check('hôte déduit du compte', c.host === 'zz.r2.cloudflarestorage.com');

console.log(f === 0 ? '\nTOUS LES TESTS PASSENT' : `\n${f} test(s) échoué(s)`);
process.exit(f === 0 ? 0 : 1);
