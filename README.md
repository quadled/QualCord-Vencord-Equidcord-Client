# <img src="src/qualcord-logo.png" width="42" align="left" alt="ZenCord"> ZenCord Client

[![Version](https://img.shields.io/badge/version-1.0.63-171719?style=flat&logo=github)](https://github.com/quadled/ZenCord)
[![Discord](https://img.shields.io/discord/1442497818764771512?color=5865F2&label=ZenCord%20Discord&logo=discord&logoColor=white)](https://discord.gg/Pk3dVqS5Hn)
[![Windows](https://img.shields.io/badge/Windows-Ready-blue?style=flat&logo=windows)](https://raw.githubusercontent.com/quadled/ZenCord/main/installer/ZenCordInstaller.exe)
[![Linux](https://img.shields.io/badge/Linux-Ready-FCC624?style=flat&logo=linux&logoColor=black)](https://raw.githubusercontent.com/quadled/ZenCord/main/installer/install.sh)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)

**ZenCord** ist ein hochmoderner, maßgeschneiderter Discord-Client mit über 300+ Plugins, einem revolutionären **In-App Live Plugin Studio**, exklusivem Glassmorphic-Design und vollständiger Anpassbarkeit.

> 💬 **Offizieller Discord-Server:** Tritt unserer Community bei unter [discord.gg/Pk3dVqS5Hn](https://discord.gg/Pk3dVqS5Hn) für Updates, Support und Plugin-Sharing!

---

## ⚡ Highlights & Features

* 💻 **Live Plugin Studio (In-App IDE):** Programmiere eigene Discord-Plugins direkt in der Discord-App! Mit Sofort-Kompilierung, Live-Testen ohne Neustart, fertigen Vorlagen (Slash-Commands, Toasts, Chatbar-Buttons, CSS) und dauerhafter Speicherung.
* 📌 **ZenCord Community Pinning:** Der offizielle ZenCord-Server ist fest an oberster Stelle deiner Serverliste verankert (unverschiebbar).
* 🚀 **1-Klick Standalone Installer:** Kein Node.js, kein Git und kein pnpm erforderlich. Einfach `.exe` herunterladen und mit einem Klick in Discord installieren!
* 🔝 **Optimierte Sidebar:** ZenCord-Einstellungen befinden sich standardmäßig ganz oben in den Discord-Optionen.
* 🎨 **Individuelles Dashboard:** Glassmorphes HTML/CSS-Dashboard mit Live-Statistiken über aktive und eigene Plugins.

---

## 📥 Installation / Herunterladen

### 🚀 Option 1: 1-Klick Installer (Empfohlen für alle Nutzer)
> **Du brauchst weder Git, Node.js noch pnpm!**

1. **Lade den Installer herunter:**
   👉 [**Download ZenCordInstaller.exe**](https://raw.githubusercontent.com/quadled/ZenCord/main/installer/ZenCordInstaller.exe)
2. Führe die heruntergeladene `ZenCordInstaller.exe` aus.
3. Klicke auf **`⚡ In Discord installieren`**.
4. Discord startet sofort automatisch mit ZenCord! 🎉

*(Über dieselbe Datei kannst du ZenCord jederzeit mit einem Klick aktualisieren oder deinstallieren).*

---

### 💻 Option 2: Windows 1-Befehl PowerShell Installation (Ohne Download)
Öffne PowerShell auf deinem PC und füge einfach diesen einen Befehl ein:
```powershell
irm https://raw.githubusercontent.com/quadled/ZenCord/main/installer/install.ps1 | iex
```
ZenCord wird vollautomatisch heruntergeladen, eingerichtet und Discord wird neu gestartet.

---

### 🐧 Option 3: Linux 1-Befehl Terminal Installation (Empfohlen für Linux / Steam Deck)
Öffne dein Terminal und führe diesen Befehl aus:
```bash
sh -c "$(curl -fsSL https://raw.githubusercontent.com/quadled/ZenCord/main/installer/install.sh)"
```
* Unterstützt native Pakete (.deb, .rpm, Arch Linux / Manjaro, openSUSE) und **Flatpak** (`com.discordapp.Discord`)!
* Erkennt automatisch Stable, PTB, Canary und Development Builds.
* Zur Deinstallation einfach denselben Befehl mit `--uninstall` aufrufen:
  ```bash
  sh -c "$(curl -fsSL https://raw.githubusercontent.com/quadled/ZenCord/main/installer/install.sh)" -- --uninstall
  ```

---

### 🛠️ Option 4: Aus Quellcode kompilieren (Für Entwickler)

#### Voraussetzungen:
* [Node.js (LTS Version)](https://nodejs.org/)
* [Git](https://git-scm.com/)

#### 1. Repository klonen:
```shell
git clone https://github.com/quadled/ZenCord.git
cd ZenCord
```

#### 2. PNPM installieren (falls noch nicht vorhanden):
```shell
npm install -g pnpm
```

#### 3. Abhängigkeiten installieren & ZenCord kompilieren:
```shell
pnpm install
pnpm build
```

#### 4. In deinen Discord Client einbinden (Inject):
```shell
pnpm inject
```
> *(Unter Windows kannst du alternativ einfach die Datei `inject.cmd` mit einem Doppelklick ausführen!)*

Starte Discord anschließend neu – ZenCord ist sofort aktiv!

---

### Option 2: Schnelle Windows Batch-Skripte

Im Projektverzeichnis stehen dir fertige `.cmd`-Dateien zur Verfügung:
* `build.cmd` – Kompiliert den Client und erhöht die Versionsnummer automatisch.
* `inject.cmd` – Injiziert ZenCord blitzschnell in dein installiertes Discord.
* `uninject.cmd` – Entfernt ZenCord sauber aus Discord.
* `dev.cmd` – Startet den Live-Watcher für Entwickler.

---

## 🛠️ Eigene Plugins entwickeln

Öffne in Discord einfach die **ZenCord-Einstellungen** und klicke auf **`[ ⚡ Live Plugin Studio ]`**. 

Du kannst dort direkt JavaScript/TypeScript-Code schreiben:
```javascript
export default definePlugin({
    name: "MeinPlugin",
    description: "Mein erstes Discord Plugin",
    start() {
        showToast("Mein Plugin läuft live!", { variant: "success" });
    },
    stop() {
        showToast("Plugin gestoppt.");
    }
});
```
Klicke auf **▶ Live Ausführen & Testen** – dein Code läuft sofort im Discord-Client, ohne Neustart!

---

## 👥 Credits & Danksagung

ZenCord basiert auf und dankt den Open-Source-Projekten:
* [Vencord](https://github.com/Vendicated/Vencord) von Vendicated & Mitwirkenden
* [Equicord](https://github.com/Equicord/Equicord) & Suncord
* [ZenCord Team](https://github.com/quadled) & Community
