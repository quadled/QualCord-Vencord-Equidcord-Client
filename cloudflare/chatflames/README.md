# Qualcord ChatFlames • Cloudflare Pages Sync & Admin Dashboard

Dieser Ordner enthaelt das komplette Backend (Cloudflare Pages Functions + KV) und das Admin-Dashboard fuer **ChatFlames**, damit:
1. Beide Nutzer mit Qualcord exakt denselben Flammen-Stand teilen (kein Neubeginn bei `1`).
2. Du ueber das Admin-Dashboard anderen Nutzern jederzeit Flammen geben, erhoehen (`+1`) oder erloschene Flammen wiederherstellen kannst.

## Einrichtung auf Cloudflare Pages (ca. 2 Minuten)

1. **KV Namespace anlegen:**
   - Im Cloudflare Dashboard unter **Storage & Databases -> KV** einen neuen Namespace anlegen, z. B. `qualcord-chatflames`.
2. **Cloudflare Pages Projekt erstellen:**
   - **Workers & Pages -> Create -> Pages -> Connect to Git** -> dieses Repository auswaehlen (`QualCord-Vencord-Equidcord-Client`).
   - **Build command:** *(leer lassen)*
   - **Build output directory:** `public`
   - **Root directory:** `cloudflare/chatflames`
   - Deploy starten.
3. **Bindings & Admin-Passwort setzen (Projekt -> Settings):**
   - **Functions -> KV namespace bindings:**
     - Variable name: `FLAMES_KV`
     - KV namespace: `qualcord-chatflames`
   - **Environment variables (Production & Preview):**
     - Name: `ADMIN_PASSWORD`
     - Value: *(dein geheimes Admin-Passwort, am besten als Encrypt/Secret)*
   - Danach unter **Deployments -> Retry deployment** einmal neu deployen, damit die Bindings aktiv werden.

## Client verbinden
1. Oeffne deine neue Pages-URL (z. B. `https://qualcord-chatflames.pages.dev`) — dort erscheint direkt das **Admin Dashboard**.
2. Trage dieselbe URL in Discord unter **Einstellungen -> Plugins -> ChatFlames -> Server-URL (`serverUrl`)** ein (oder lass sie fest als Standard-URL in den Qualcord-Builds hinterlegen).
