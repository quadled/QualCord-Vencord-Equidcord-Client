# Qualcord ChatFlames • Cloudflare Workers / Pages Sync & Admin Dashboard

Dieser Ordner enthaelt das komplette Backend + Admin-Dashboard fuer **ChatFlames** und funktioniert direkt mit **Cloudflare Workers Builds (`npx wrangler deploy`)**.

## Einrichtung auf Cloudflare (ca. 2 Minuten)

1. **KV Namespace anlegen:**
   - Im Cloudflare Dashboard unter **Storage & Databases -> KV** einen neuen Namespace anlegen, z. B. `qualcord-chatflames`.
2. **Cloudflare Worker aus Git erstellen:**
   - **Workers & Pages -> Create -> Import a repository** -> dieses Repository auswaehlen (`QualCord-Vencord-Equidcord-Client`).
   - **Root directory / Path:** `cloudflare/chatflames`
   - **Build command:** *(leer lassen)*
   - **Deploy command:** `npx wrangler deploy` (Standard)
   - Deploy starten.
3. **Bindings & Admin-Passwort setzen (im Projekt unter Settings):**
   - **Bindings (Variables and Secrets -> Add -> KV Namespace):**
     - Variable name: `FLAMES_KV`
     - KV namespace: `qualcord-chatflames`
   - **Variables and Secrets (Add -> Secret):**
     - Variable name: `ADMIN_PASSWORD`
     - Value: *(dein geheimes Admin-Passwort)*
   - Danach unter **Deployments -> Retry deployment** einmal neu deployen.

*(Falls du stattdessen klassisches Cloudflare Pages nutzt, lautet der Deploy-Befehl `npx wrangler pages deploy public`.)*

## Client verbinden
1. Oeffne deine neue `.workers.dev`-URL (z. B. `https://qualcord-chatflames.<name>.workers.dev`) — dort erscheint direkt das **Admin Dashboard**.
2. Trage dieselbe URL in Discord unter **Einstellungen -> Plugins -> ChatFlames -> Server-URL (`serverUrl`)** ein.
