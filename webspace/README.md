# Qualcord ChatFlames • Webspace Server & Admin Dashboard

Dieser Ordner enthaelt das komplette PHP-Backend + Admin Dashboard fuer **ChatFlames** (ohne Cloudflare-Limits, funktioniert auf jedem normalen PHP-Webspace).

## Hochladen (3 Schritte)
1. **Passwort setzen:** Oeffne [config.php](./config.php) und aendere `ADMIN_PASSWORD` von `BitteAendern123!` auf dein eigenes sicheres Passwort.
2. **Auf den Webspace laden:** Lade den gesamten Inhalt von `webspace/` (inkl. `index.html`, `config.php`, `.htaccess`, `api/`, `data/`) per FTP / Plesk / cPanel in deinen Webspace-Ordner (z. B. `https://deine-domain.de/flames/` oder direkt ins Hauptverzeichnis).
   - Stelle sicher, dass PHP (7.4+ / 8.x) aktiv ist und der Ordner `data/` Schreibrechte hat (Standard `755`).
3. **In Qualcord eintragen:**
   - Oeffne deine Webspace-URL im Browser -> dort erscheint direkt dein **Admin Dashboard**.
   - Trage deine Webspace-URL (z. B. `https://deine-domain.de/flames`) in Discord unter **Einstellungen -> Plugins -> ChatFlames -> `serverUrl`** ein (oder schick sie mir, dann hinterlege ich sie fest als Standard-URL).
