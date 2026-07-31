# upload-server — dépôt de vidéos (Imitation)

Petit service Node **sans aucune dépendance**. Il garde la clé R2 et distribue
des **URLs signées temporaires** : le navigateur envoie ensuite le fichier
**directement à R2**, les octets ne passent jamais par ce serveur.

Aucune base de données : la vérité, c'est le bucket. On le liste pour savoir
quels `vid_XX` existent et attribuer le numéro suivant.

## Déployer sur Render
Service **Web**, `npm start`, Node ≥ 18. Variables d'environnement :

| Variable | Rôle |
|---|---|
| `UPLOAD_PASSWORD` | le mot de passe partagé (obligatoire, sinon tout est refusé) |
| `R2_ACCOUNT_ID` | l'identifiant de compte Cloudflare |
| `R2_BUCKET` | le nom du bucket |
| `R2_ACCESS_KEY_ID` | clé d'accès R2 |
| `R2_SECRET_ACCESS_KEY` | **secret** R2 (ne jamais le mettre ailleurs) |
| `DISCORD_WEBHOOK` | *(optionnel)* URL de webhook pour être prévenu à chaque dépôt |
| `MAX_MB` | *(optionnel)* taille max par fichier, défaut 80 |
| `ALLOW_ORIGIN` | *(optionnel)* `https://mathyslan.github.io` pour restreindre |

## CORS du bucket (indispensable)
L'envoi va du navigateur **directement** vers R2 : il faut l'autoriser.
Dans Cloudflare → R2 → ton bucket → Settings → CORS Policy :

```json
[
  {
    "AllowedOrigins": ["https://mathyslan.github.io"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

## Vérifier
`GET /health` → dit si le mot de passe et R2 sont configurés (sans jamais
révéler les clés).

## Tester
```
node test-r2.js       # signature, numérotation, catalogue
```
# upload_server
