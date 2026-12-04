/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { app } from "electron";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

const suffix = IS_DEV ? "dev" : "";

const defaultZenCordDir = process.env.DISCORD_USER_DATA_DIR
    ? join(process.env.DISCORD_USER_DATA_DIR, "..", "ZenCordData", suffix)
    : join(app.getPath("userData"), "..", "ZenCord", suffix);

const defaultQualcordDir = process.env.DISCORD_USER_DATA_DIR
    ? join(process.env.DISCORD_USER_DATA_DIR, "..", "QualcordData", suffix)
    : join(app.getPath("userData"), "..", "Qualcord", suffix);

const legacyEquicordDir = process.env.DISCORD_USER_DATA_DIR
    ? join(process.env.DISCORD_USER_DATA_DIR, "..", "EquicordData", suffix)
    : join(app.getPath("userData"), "..", "Equicord", suffix);

function migrateLegacyDataDir() {
    const zenSettings = join(defaultZenCordDir, "settings");
    if (existsSync(zenSettings)) return;

    const legacySource = existsSync(join(defaultQualcordDir, "settings"))
        ? defaultQualcordDir
        : existsSync(join(legacyEquicordDir, "settings"))
            ? legacyEquicordDir
            : null;

    if (!legacySource) return;

    try {
        mkdirSync(defaultZenCordDir, { recursive: true });
        for (const sub of ["settings", "themes", "MessageLoggerData", "dev"]) {
            const src = join(legacySource, sub);
            const dest = join(defaultZenCordDir, sub);
            if (existsSync(src) && !existsSync(dest)) {
                cpSync(src, dest, { recursive: true });
            }
        }
    } catch (err) {
        console.error("[ZenCord] Failed to migrate legacy data dir:", err);
    }
}

migrateLegacyDataDir();

export const DATA_DIR = process.env.ZENCORD_USER_DATA_DIR ?? process.env.QUALCORD_USER_DATA_DIR ?? process.env.EQUICORD_USER_DATA_DIR ?? defaultZenCordDir;

export const SETTINGS_DIR = join(DATA_DIR, "settings");
export const THEMES_DIR = join(DATA_DIR, "themes");
export const QUICK_CSS_PATH = join(SETTINGS_DIR, "quickCss.css");
export const SETTINGS_FILE = join(SETTINGS_DIR, "settings.json");
export const NATIVE_SETTINGS_FILE = join(SETTINGS_DIR, "native-settings.json");
export const DEV_MIGRATED = join(SETTINGS_DIR, "migration");
export const ALLOWED_PROTOCOLS = [
    "https:",
    "http:",
    "steam:",
    "spotify:",
    "com.epicgames.launcher:",
    "tidal:",
    "itunes:",
    "vrcx:",
    "tg:",
];

export const IS_VANILLA = /* @__PURE__ */ process.argv.includes("--vanilla");

if (IS_DEV) {
    const prodDir = join(DATA_DIR, "..");
    const settings = join(prodDir, "settings", "settings.json");
    const quickCss = join(prodDir, "settings", "quickCss.css");

    let migrated = false;
    if (existsSync(DEV_MIGRATED)) {
        const content = readFileSync(DEV_MIGRATED, "utf-8");
        migrated = content.includes("migrated");
    }

    if (!migrated) {
        setTimeout(() => {
            try {
                if (existsSync(settings)) copyFileSync(settings, SETTINGS_FILE);
                if (existsSync(quickCss)) copyFileSync(quickCss, QUICK_CSS_PATH);
                writeFileSync(DEV_MIGRATED, "migrated");
                app.relaunch();
                app.exit(0);
            } catch (err) {
                console.error("[ZenCord] Failed to copy prod data:", err);
            }
        }, 5000);
    }
}
