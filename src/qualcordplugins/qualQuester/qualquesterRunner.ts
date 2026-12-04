/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// @ts-nocheck
/*
 * Questify Quest Completer Runner for ZenCord
 * Powered by ZenCord Client
 */

import { ZENCORD_LOGO } from "../../qualcordLogo";

export function launchQualquester() {
    (async () => {
        "use strict";

        /* ── config (Safe for users to edit) ────────────────────────── */

        const CONFIG = {
            NAME: "Questify",
            VERSION: "v5.0.0",
            THEME: "#e4e4e7",
            SUCCESS: "#3BA55C",
            WARN: "#faa61a",
            ERR: "#f04747",
            HIDE_ACTIVITY: false,
            PLAY_SESSION_TAIL_MIN: 2,
            MAX_LOG_ITEMS: 80
        };

        /* ── internal system limits (DO NOT EDIT) ─────────────────── */

        const SYS = Object.freeze({
            MAX_TIME: 25 * 60 * 1000, // hard abort per task (25 min)
            HEARTBEAT_GRACE: 90 * 1000, // GAME/STREAM: give up if Discord sends no heartbeat
            MAX_TASK_FAILURES: 5, // consecutive network failures
            MAX_RETRIES: 3, // 429/5xx transient error retries
            IS_DESKTOP: typeof window.DiscordNative !== "undefined"
        });

        const STORAGE_KEY = "zencord_questify_prefs_v1";
        const LEGACY_STORAGE_KEY = "zencord_qualquester_prefs_v1";
        const loadPrefs = () => {
            try {
                const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
                return raw ? JSON.parse(raw) : {};
            } catch {
                return {};
            }
        };
        const savePrefs = patch => {
            try {
                const next = { ...loadPrefs(), ...patch };
                localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
            } catch {}
        };
        const savedPrefs = loadPrefs();

        // mutable runtime state lives here, CONFIG stays read-only
        const RUNTIME = {
            running: true,
            userStopped: false,
            cleanups: new Set(), // tracks active event listeners for safe shutdown
            autoEnroll: savedPrefs.autoEnroll ?? true,
            autoClaim: savedPrefs.autoClaim ?? false,
            hideActivity: savedPrefs.hideActivity ?? CONFIG.HIDE_ACTIVITY,
            playSound: savedPrefs.playSound ?? false,
            randomDelay: savedPrefs.randomDelay ?? false,
            showLogs: savedPrefs.showLogs ?? true
        };

        /* ── audio cue ───────────────────────────────────────────────── */
        const Sound = {
            _ctx: null,
            play(type) {
                if (!RUNTIME.playSound) return;
                try {
                    const Ctx = window.AudioContext || window.webkitAudioContext;
                    if (!Ctx) return;
                    if (!this._ctx || this._ctx.state === "closed") this._ctx = new Ctx();
                    const ctx = this._ctx;
                    const o = ctx.createOscillator();
                    const g = ctx.createGain();
                    o.connect(g); g.connect(ctx.destination);
                    o.type = "sine";
                    const t0 = ctx.currentTime;
                    if (type === "done") {
                        // C5 E5 G5 arpeggio
                        o.frequency.setValueAtTime(523.25, t0);
                        o.frequency.setValueAtTime(659.25, t0 + 0.12);
                        o.frequency.setValueAtTime(783.99, t0 + 0.24);
                        g.gain.setValueAtTime(0.55, t0);
                        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
                        o.start(t0); o.stop(t0 + 0.6);
                    } else {
                        o.frequency.value = 880; // A5
                        g.gain.setValueAtTime(0.45, t0);
                        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
                        o.start(t0); o.stop(t0 + 0.2);
                    }
                } catch (_) { }
            }
        };

        /* ── OAuth consent gate ────────────────────────────────────── */
        const Consent = {
            _granted: new Set(),
            TIMEOUT: 60000,
            SCOPES: ["identify", "applications.commands", "applications.entitlements"],
            ask(appId, appName) {
                if (this._granted.has(appId)) return Promise.resolve(true);
                return new Promise(resolve => {
                    const ov = document.createElement("div");
                    ov.id = "questify-consent";
                    ov.style.cssText = "position:fixed;inset:0;z-index:1002;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);font-family:var(--font-primary);";
                    ov.innerHTML = `<div style="width:420px;max-width:92vw;background:var(--background-base-low);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);box-shadow:var(--shadow-button-overlay);color:var(--text-default);overflow:hidden;">
                        <div style="padding:14px 16px;background:var(--background-mod-muted);border-bottom:1px solid var(--border-subtle);font-weight:700;color:var(--text-strong);">Questify - Authorize application?</div>
                        <div style="padding:16px;font-size:13px;line-height:1.5;">
                            <div>To complete this achievement quest, Questify needs to OAuth-authorize this app on your Discord account:</div>
                            <div id="oc-app" style="font-weight:700;color:var(--text-strong);margin:6px 0;"></div>
                            <div style="color:var(--text-muted);">Scopes requested:</div>
                            <ul id="oc-scopes" style="margin:4px 0 10px;padding-left:18px;color:var(--text-muted);"></ul>
                            <div style="color:var(--text-feedback-warning);">The app's backend receives a real authorization code. Questify revokes the grant immediately after the quest is marked complete. Discord enforcement against quest automation can affect the whole account.</div>
                            <label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-size:12px;color:var(--text-muted);">
                                <input type="checkbox" id="oc-remember" class="native-cb"> Don't ask again for this app this session</label>
                        </div>
                        <div style="display:flex;gap:10px;padding:12px 16px;border-top:1px solid var(--border-subtle);">
                            <button id="oc-no" class="quest-pick-btn deselect" style="flex:1;">Cancel</button>
                            <button id="oc-yes" class="quest-pick-btn start" style="flex:1;">Authorize</button>
                        </div></div>`;
                    document.body.appendChild(ov);
                    ov.querySelector("#oc-app").textContent = appName ? `${appName} (${appId})` : `App ${appId}`;
                    const ul = ov.querySelector("#oc-scopes");
                    this.SCOPES.forEach(s => { const li = document.createElement("li"); li.textContent = s; ul.appendChild(li); });
                    let done = false;
                    const finish = v => {
                        if (done) return; done = true;
                        clearTimeout(timer); document.removeEventListener("keydown", onKey);
                        if (v && ov.querySelector("#oc-remember").checked) this._granted.add(appId);
                        ov.remove(); resolve(v);
                    };
                    const onKey = e => { if (e.key === "Escape") finish(false); };
                    ov.querySelector("#oc-yes").addEventListener("click", () => finish(true));
                    ov.querySelector("#oc-no").addEventListener("click", () => finish(false));
                    ov.addEventListener("mousedown", e => { if (e.target === ov) finish(false); });
                    document.addEventListener("keydown", onKey);
                    const timer = setTimeout(() => finish(false), this.TIMEOUT);
                });
            }
        };

        const ICONS = Object.freeze({
            ZENCORD: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 100 100\" fill=\"none\"><defs><linearGradient id=\"qqZenGrad\" x1=\"10\" y1=\"10\" x2=\"90\" y2=\"90\" gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#979797\"/><stop offset=\"1\" stop-color=\"#000000\"/></linearGradient></defs><rect x=\"5\" y=\"5\" width=\"90\" height=\"90\" rx=\"26\" fill=\"#171719\" stroke=\"#383a42\" stroke-width=\"3\"/><path d=\"M 50 20 C 33 20 20 33 20 50 C 20 67 33 80 50 80 C 65 80 77 69 79 55\" stroke=\"url(#qqZenGrad)\" stroke-width=\"6\" stroke-linecap=\"round\"/><circle cx=\"50\" cy=\"50\" r=\"15\" fill=\"#f8f8f8\"/><circle cx=\"50\" cy=\"20\" r=\"4\" fill=\"#8a8a8a\"/><circle cx=\"79\" cy=\"55\" r=\"4\" fill=\"#3a3a3a\"/></svg>",
            OPT: "<svg width=\"15\" height=\"15\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M10.56 1.1c-.46.05-.7.53-.64.98.18 1.16-.19 2.2-.98 2.53-.8.33-1.79-.15-2.49-1.1-.27-.36-.78-.52-1.14-.24-.77.59-1.45 1.27-2.04 2.04-.28.36-.12.87.24 1.14.96.7 1.43 1.7 1.1 2.49-.33.8-1.37 1.16-2.53.98-.45-.07-.93.18-.99.64a11.1 11.1 0 0 0 0 2.88c.06.46.54.7.99.64 1.16-.18 2.2.19 2.53.98.33.8-.14 1.79-1.1 2.49-.36.27-.52.78-.24 1.14.59.77 1.27 1.45 2.04 2.04.36.28.87.12 1.14-.24.7-.95 1.7-1.43 2.49-1.1.8.33 1.16 1.37.98 2.53-.07.45.18.93.64.99a11.1 11.1 0 0 0 2.88 0c.46-.06.7-.54.64-.99-.18-1.16.19-2.2.98-2.53.8-.33 1.79.14 2.49 1.1.27.36.78.52 1.14.24.77-.59 1.45-1.27 2.04-2.04.28-.36.12-.87-.24-1.14-.96-.7-1.43-1.7-1.1-2.49.33-.8 1.37-1.16 2.53-.98.45.07.93-.18.99-.64a11.1 11.1 0 0 0 0-2.88c-.06-.46-.54-.7-.99-.64-1.16.18-2.2-.19-2.53-.98-.33-.8.14-1.79 1.1-2.49.36-.27.52-.78.24-1.14a11.07 11.07 0 0 0-2.04-2.04c-.36-.28-.87-.12-1.14.24-.7.96-1.7 1.43-2.49 1.1-.8-.33-1.16-1.37-.98-2.53.07-.45-.18-.93-.64-.99a11.1 11.1 0 0 0-2.88 0ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z\"/></svg>",
            REFRESH: "<svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 12a9 9 0 1 1-2.64-6.36\"/><polyline points=\"21 3 21 9 15 9\"/></svg>",
            SEARCH: "<svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" y1=\"21\" x2=\"16.65\" y2=\"16.65\"/></svg>",
            ORB: "<svg width=\"13\" height=\"13\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15.5a5.5 5.5 0 1 1 5.5-5.5 5.5 5.5 0 0 1-5.5 5.5Z\"/></svg>",
            BOLT: "<svg width=\"15\" height=\"15\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M11 21h-1l1-7H7.5c-.58 0-.57-.32-.29-.62L14.5 3h1l-1 7h3.5c.58 0 .57.32.29.62L11 21z\"/></svg>",
            VIDEO: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M10 16.5l6-4.5-6-4.5v9zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z\"/></svg>",
            GAME: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z\"/></svg>",
            STREAM: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z\"/></svg>",
            ACTIVITY: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 14.5c-2.49 0-4.5-2.01-4.5-4.5S9.51 7.5 12 7.5s4.5 2.01 4.5 4.5-2.01 4.5-4.5 4.5zm0-5.5c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1z\"/></svg>",
            CHECK: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z\"/></svg>",
            CLOCK: "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.59 8 8-3.59 8-8 8z\"/><path d=\"M12.5 7H11v6l5.25 3.15.75-1.23-4.5-2.67z\"/></svg>",
            STOP: "<svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M6 6h12v12H6z\"/></svg>"
        });

        const fmtDuration = sec => {
            const s = Math.max(0, Math.floor(sec || 0));
            const m = Math.floor(s / 60);
            const r = s % 60;
            const h = Math.floor(m / 60);
            const mm = m % 60;
            if (h > 0) return `${h}:${String(mm).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
            return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
        };

        const fmtTargetShort = (sec, type) => {
            if (type === "ACHIEVEMENT") return `${sec} Ziel(e)`;
            const s = Math.max(0, Math.floor(sec || 0));
            if (s < 60) return `${s} Sek.`;
            const m = Math.round(s / 60);
            return `${m} Min.`;
        };

        const CONST = Object.freeze({
            ID: "1412491570820812933",
            EVT: Object.freeze({
                HEARTBEAT: "QUESTS_SEND_HEARTBEAT_SUCCESS",
                HEARTBEAT_FAIL: "QUESTS_SEND_HEARTBEAT_FAILURE",
                GAME: "RUNNING_GAMES_CHANGE",
                RPC: "LOCAL_ACTIVITY_UPDATE"
            })
        });

        // bail early or toggle if another instance is already running
        if (window.questifyLock || window.qualquesterLock || window.orionLock) {
            const existingUI = document.getElementById("questify-ui") || document.getElementById("qualquester-ui") || document.getElementById("orion-ui");
            if (existingUI) {
                existingUI.style.display = existingUI.style.display === "none" ? "flex" : "none";
            }
            return console.warn(`[${CONFIG.NAME}] Toggled existing Questify window.`);
        }
        window.questifyLock = true;
        window.qualquesterLock = true;
        window.orionLock = true;

        /* ── util ──────────────────────────────────────────────────── */

        const sleep = ms => new Promise(r => setTimeout(r, ms));
        const rnd = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
        const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

        const notExpired = q => {
            try {
                const store = Mods.QuestStore;
                if (typeof store?.isQuestExpired === "function") return store.isQuestExpired(q.id) !== true;
            } catch (_) { }
            const e = new Date(q.config?.expiresAt ?? 0).getTime();
            return Number.isNaN(e) || e > Date.now();
        };

        const orbReward = config => {
            const rewards = config?.rewardsConfig?.rewards;
            if (!Array.isArray(rewards)) return null;
            const amount = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

            let orbs = 0, premium = 0;
            for (const r of rewards) {
                const base = amount(r?.orbQuantity);
                if (!base) continue;
                orbs += base;
                premium += amount(r?.premiumOrbQuantity) || base;
            }
            return orbs > 0 ? { orbs, premium } : null;
        };

        const canUseMoreQuestOrbs = () => {
            try {
                const user = Mods.UserStore?.getCurrentUser?.();
                return user != null && Mods.Premium?.canUseMoreQuestOrbs?.(user) === true;
            } catch {
                return false;
            }
        };

        const orbPayout = (reward, boosted) => (reward ? (boosted ? reward.premium : reward.orbs) : 0);
        const fmtOrbs = (reward, boosted) => (reward ? `${orbPayout(reward, boosted)} Orbs` : "");

        const orbBalance = v => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

        const readOrbBalance = async () => {
            const account = Mods.UserStore?.getCurrentUser?.()?.id ?? null;
            if (!account) throw new Error("no account is signed in");
            const store = Mods.OrbStore;
            const stored = orbBalance(store?.getCurrentBalance?.() ?? store?.balance);
            if (stored !== null) return stored;
            const res = await Mods.API.get({ url: "/users/@me/virtual-currency/balance" });
            const after = Mods.UserStore?.getCurrentUser?.()?.id ?? null;
            if (after !== account) throw new Error("the account changed during the read");
            return orbBalance(res?.body?.balance);
        };

        const sealedFor = questId => {
            try { return Mods.QuestStore?.getQuest?.(questId)?.trafficMetadataSealed ?? null; }
            catch (_) { return null; }
        };

        const CONSOLE_ONLY_KEYS = new Set(["PLAY_ON_XBOX", "PLAY_ON_PLAYSTATION"]);

        const taskKeys = tasks => (tasks instanceof Map ? [...tasks.keys()] : Object.keys(tasks ?? {}));
        const taskAt = (tasks, key) => (tasks instanceof Map ? tasks.get(key) : tasks?.[key]);

        const selectTaskConfig = config => {
            const current = config?.taskConfigV2;
            if (taskKeys(current?.tasks).length > 0) return current;
            const legacy = config?.taskConfig;
            if (taskKeys(legacy?.tasks).length > 0) return legacy;
            return current ?? legacy ?? null;
        };

        const UNAUTOMATABLE_KEYS = new Map([
            ["ACHIEVEMENT_IN_GAME", "That needs the game linked to your account and an achievement earned inside the game itself, which nothing running in Discord can do for you."]
        ]);

        const questBlocker = ({ name, hasTaskConfig, keys, typeData, isDesktop }) => {
            if (!hasTaskConfig) return `"${name}" has no usable task config, so there is nothing to drive.`;

            if (!typeData) {
                if (!keys.length) return `"${name}" lists no tasks at all, so there is nothing to drive.`;
                if (keys.every(k => CONSOLE_ONLY_KEYS.has(k))) return `"${name}" is console-only (${keys.join(", ")}), so no desktop client can run it.`;

                const named = keys.find(k => UNAUTOMATABLE_KEYS.has(k));
                if (named) {
                    return keys.length === 1
                        ? `"${name}" offers only ${named}. ${UNAUTOMATABLE_KEYS.get(named)}`
                        : `"${name}" offers ${keys.join(", ")}, and none of them run here. The one we know about is ${named}. ${UNAUTOMATABLE_KEYS.get(named)}`;
                }

                return `"${name}" uses an unsupported task type (${keys.join(", ")}).`;
            }

            const { type, target, appId } = typeData;

            if (!isDesktop && (type === "GAME" || type === "STREAM")) return `"${name}" needs the desktop app for its ${type} task.`;
            if (target <= 0) return `"${name}" has an invalid target (${target}).`;
            if ((type === "GAME" || type === "STREAM") && !appId) return `"${name}" has no application id in its config, so the game cannot be spoofed.`;

            return null;
        };

        const recordOutcome = (outcomes, id, outcome) => {
            if (outcomes.get(id) === "completed") return;
            outcomes.set(id, outcome);
        };

        const summarizeRun = outcomes => {
            let finished = 0, blocked = 0, failed = 0;
            for (const outcome of outcomes.values()) {
                if (outcome === "completed") finished++;
                else if (outcome === "blocked") blocked++;
                else failed++;
            }

            if (!blocked && !failed) return { finished, blocked, failed, line: "All available quests are completed!", playDone: true };

            const parts = [];
            if (finished) parts.push(`${finished} quest(s) finished`);
            if (blocked) parts.push(`${blocked} skipped because this client cannot drive them`);
            if (failed) parts.push(`${failed} failed`);
            return { finished, blocked, failed, line: `Nothing left to run. ${parts.join(", ")}.`, playDone: finished > 0 };
        };

        const futureDate = raw => {
            try {
                if (!raw) return null;
                const when = raw instanceof Date ? raw : new Date(raw);
                return Number.isNaN(when.getTime()) || when.getTime() <= Date.now() ? null : when;
            } catch (_) { return null; }
        };

        const enrollmentBlockedUntil = () => futureDate(Mods.QuestStore?.questEnrollmentBlockedUntil);

        const questAccessSuspendedUntil = () => {
            const store = Mods.QuestStore;
            if (!store) return null;
            const explicit = futureDate(store.questAccessSuspendedUntil);
            if (explicit) return explicit;
            return store.isQuestAccessSuspended === true ? new Date(0) : null;
        };

        const buildStreamKey = () => {
            try {
                const ownerId = Mods.UserStore?.getCurrentUser?.()?.id;
                if (!ownerId) return null;

                const dm = Mods.ChanStore?.getSortedPrivateChannels()?.[0]?.id;
                if (dm) return `call:${dm}:${ownerId}`;

                for (const g of Object.values(Mods.GuildChanStore?.getAllGuilds() ?? {})) {
                    const vc = g?.VOCAL?.[0]?.channel;
                    const guildId = vc?.guild_id ?? g?.id;
                    if (vc?.id && guildId) return `guild:${guildId}:${vc.id}:${ownerId}`;
                }
                return null;
            } catch (e) {
                Logger.log(`[Task] Stream key lookup error: ${e.message}`, "debug");
                return null;
            }
        };

        /* ── error classification ─────────────────────────────────── */

        const ErrorHandler = {
            RETRYABLE: new Set([429, 500, 502, 503, 504, 408]),
            CLIENT_ERRORS: new Set([400, 403, 404, 409, 410]),

            classify(error) {
                const status = error?.status ?? error?.statusCode;
                return {
                    isRetryable: this.RETRYABLE.has(status),
                    isClientError: this.CLIENT_ERRORS.has(status),
                    status,
                    message: error?.message ?? error?.body?.message ?? `HTTP ${status ?? "UNKNOWN"}`
                };
            },

            isSkippableQuest(error) {
                const status = error?.status;
                return status === 404 || status === 403 || status === 410;
            }
        };

        /* ── UI + logger ──────────────────────────────────────────── */

        const Logger = {
            root: null, tasks: new Map(), tickerId: null, _hotkey: null,
            logCount: 0, logsCollapsed: !RUNTIME.showLogs, _onRefreshQuests: null,

            init() {
                const oldUI = document.getElementById("questify-ui") || document.getElementById("qualquester-ui") || document.getElementById("orion-ui"); if (oldUI) oldUI.remove();
                const oldStyle = document.getElementById("questify-styles") || document.getElementById("qualquester-styles") || document.getElementById("orion-styles"); if (oldStyle) oldStyle.remove();

                const style = document.createElement("style");
                style.id = "questify-styles";
                style.innerHTML = `
                    @keyframes qqSlideIn {
                        from { transform: translateY(-14px) scale(0.98); opacity: 0; }
                        to { transform: translateY(0) scale(1); opacity: 1; }
                    }
                    @keyframes qqFadeOut {
                        from { opacity: 1; transform: scale(1); }
                        to { opacity: 0; transform: scale(0.96); margin: 0; padding: 0; height: 0; border: none; }
                    }
                    @keyframes qqSpin {
                        from { transform: rotate(0deg); }
                        to { transform: rotate(360deg); }
                    }
                    @keyframes qqPulse {
                        0%, 100% { opacity: 1; }
                        50% { opacity: 0.45; }
                    }

                    #questify-ui, #qualquester-ui, #orion-ui {
                        position: fixed; top: 44px; left: auto; right: 20px; width: 424px;
                        max-height: 74vh;
                        background: rgba(15, 16, 21, 0.94);
                        backdrop-filter: blur(22px) saturate(140%);
                        -webkit-backdrop-filter: blur(22px) saturate(140%);
                        color: #e4e6eb;
                        border: 1px solid rgba(255, 255, 255, 0.09);
                        border-radius: 16px;
                        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
                        z-index: 1001;
                        font-family: var(--font-primary, "gg sans", "Segoe UI", sans-serif);
                        overflow: hidden;
                        animation: qqSlideIn 0.24s cubic-bezier(0.22, 1, 0.36, 1);
                        display: flex; flex-direction: column; box-sizing: border-box;
                        user-select: none; -webkit-app-region: no-drag;
                    }

                    #questify-ui.collapsed #questify-body,
                    #questify-ui.collapsed #questify-logs-wrap,
                    #qualquester-ui.collapsed #qualquester-body,
                    #qualquester-ui.collapsed #qualquester-logs-wrap,
                    #orion-ui.collapsed #qualquester-body,
                    #orion-ui.collapsed #orion-logs-wrap {
                        display: none;
                    }
                    #questify-ui.collapsed #questify-head,
                    #qualquester-ui.collapsed #qualquester-head,
                    #orion-ui.collapsed #orion-head {
                        border-bottom: none;
                    }

                    #questify-head, #qualquester-head, #orion-head {
                        padding: 12px 14px;
                        background: linear-gradient(135deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02));
                        flex: 0 0 auto;
                        display: flex; justify-content: space-between; align-items: center;
                        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
                        cursor: grab;
                    }
                    #questify-head.dragging, #qualquester-head.dragging, #orion-head.dragging { cursor: grabbing; background: rgba(255, 255, 255, 0.12); }

                    #questify-title, #qualquester-title, #orion-title {
                        font-weight: 800; font-size: 14px; color: #ffffff;
                        display: flex; align-items: center; gap: 9px; letter-spacing: -0.2px;
                    }
                    .qq-title-stack { display: flex; flex-direction: column; line-height: 1.15; }
                    .qq-title-row { display: flex; align-items: center; gap: 6px; }
                    .qq-ver-pill {
                        font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px;
                        background: rgba(255, 255, 255, 0.12); color: #e4e4e7;
                        border: 1px solid rgba(255, 255, 255, 0.22);
                    }
                    .dev-credit { font-size: 10.5px; font-weight: 500; color: rgba(255, 255, 255, 0.5); }

                    #questify-controls, #qualquester-controls, #orion-controls { display: flex; gap: 6px; align-items: center; }
                    .ctrl-btn {
                        cursor: pointer; transition: all 0.15s ease;
                        display: inline-flex; align-items: center; justify-content: center;
                        border-radius: 8px;
                    }
                    .ctrl-icon-btn {
                        width: 28px; height: 28px;
                        background: rgba(255, 255, 255, 0.05);
                        border: 1px solid rgba(255, 255, 255, 0.08);
                        color: rgba(255, 255, 255, 0.72);
                        font-size: 12px; font-weight: 700;
                    }
                    .ctrl-icon-btn:hover { background: rgba(255, 255, 255, 0.12); color: #ffffff; }
                    .ctrl-icon-btn.active { background: rgba(255, 255, 255, 0.18); border-color: rgba(255, 255, 255, 0.35); color: #ffffff; }
                    .ctrl-icon-btn.spinning svg { animation: qqSpin 0.8s linear infinite; }
                    .ctrl-stop {
                        height: 28px; padding: 0 10px; gap: 5px;
                        font-size: 11px; font-weight: 700;
                        background: rgba(242, 63, 66, 0.14);
                        border: 1px solid rgba(242, 63, 66, 0.42);
                        color: #ff6b6e;
                    }
                    .ctrl-stop:hover { background: #f23f42; border-color: #f23f42; color: #ffffff; }

                    #questify-body, #qualquester-body, #orion-body {
                        flex: 1 1 auto; padding: 12px 14px; min-height: 0;
                        overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
                    }

                    #questify-picker-form, #qualquester-picker-form, #orion-picker-form {
                        display: flex; flex-direction: column; min-height: 0; flex: 1; gap: 10px;
                    }

                    #questify-ui ::-webkit-scrollbar, #qualquester-ui ::-webkit-scrollbar, #orion-ui ::-webkit-scrollbar { width: 5px; height: 5px; }
                    #questify-ui ::-webkit-scrollbar-track, #qualquester-ui ::-webkit-scrollbar-track, #orion-ui ::-webkit-scrollbar-track { background: transparent; }
                    #questify-ui ::-webkit-scrollbar-thumb, #qualquester-ui ::-webkit-scrollbar-thumb, #orion-ui ::-webkit-scrollbar-thumb {
                        background: rgba(255, 255, 255, 0.14); border-radius: 999px;
                    }
                    #questify-ui ::-webkit-scrollbar-thumb:hover, #qualquester-ui ::-webkit-scrollbar-thumb:hover, #orion-ui ::-webkit-scrollbar-thumb:hover {
                        background: rgba(255, 255, 255, 0.28);
                    }

                    .qq-stats-row {
                        display: grid; grid-template-columns: 1fr 1fr; gap: 8px; flex-shrink: 0;
                    }
                    .qq-stat-card {
                        background: rgba(255, 255, 255, 0.035);
                        border: 1px solid rgba(255, 255, 255, 0.07);
                        border-radius: 10px; padding: 8px 11px;
                        display: flex; flex-direction: column; gap: 2px;
                    }
                    .qq-stat-label {
                        font-size: 10px; font-weight: 700; text-transform: uppercase;
                        letter-spacing: 0.5px; color: rgba(255, 255, 255, 0.48);
                        display: flex; align-items: center; gap: 4px;
                    }
                    .qq-stat-val {
                        font-size: 14px; font-weight: 800; color: #ffffff;
                        font-variant-numeric: tabular-nums;
                    }
                    .qq-stat-val.accent { color: #94a3ff; }

                    .qq-tabs {
                        display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
                        background: rgba(0, 0, 0, 0.28); padding: 4px; border-radius: 10px;
                        border: 1px solid rgba(255, 255, 255, 0.06); flex-shrink: 0;
                    }
                    .qq-tab-btn {
                        border: none; border-radius: 7px; padding: 6px 10px;
                        font-size: 12px; font-weight: 700; cursor: pointer;
                        background: transparent; color: rgba(255, 255, 255, 0.58);
                        transition: all 0.15s ease; font-family: inherit;
                    }
                    .qq-tab-btn.active {
                        background: rgba(255, 255, 255, 0.14);
                        color: #ffffff;
                        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
                    }

                    .qq-search-wrap {
                        position: relative; display: flex; align-items: center; flex-shrink: 0;
                    }
                    .qq-search-icon {
                        position: absolute; left: 10px; color: rgba(255, 255, 255, 0.42);
                        pointer-events: none; display: flex;
                    }
                    .qq-search-input {
                        width: 100%; box-sizing: border-box;
                        padding: 8px 10px 8px 32px;
                        border-radius: 9px;
                        border: 1px solid rgba(255, 255, 255, 0.08);
                        background: rgba(255, 255, 255, 0.04);
                        color: #ffffff; font-size: 12.5px; font-family: inherit; outline: none;
                        transition: border-color 0.15s, background-color 0.15s;
                    }
                    .qq-search-input:focus {
                        border-color: rgba(255, 255, 255, 0.45);
                        background: rgba(255, 255, 255, 0.06);
                    }
                    .qq-search-input::placeholder { color: rgba(255, 255, 255, 0.36); }

                    .reward-filters { display: flex; gap: 5px; flex-wrap: wrap; flex-shrink: 0; }
                    .reward-filter, .type-filter {
                        background: rgba(255, 255, 255, 0.04);
                        border: 1px solid rgba(255, 255, 255, 0.14);
                        padding: 4px 9px; border-radius: 999px;
                        font-size: 10.5px; font-weight: 700; cursor: pointer;
                        transition: 0.15s; color: rgba(255, 255, 255, 0.85); font-family: inherit;
                    }
                    .reward-filter:hover, .type-filter:hover { background: rgba(255, 255, 255, 0.1); }
                    .reward-filter.off, .type-filter.off {
                        background: transparent; opacity: 0.38; border-color: rgba(255, 255, 255, 0.08);
                    }

                    .picker-quest-list {
                        display: flex; flex-direction: column; gap: 7px;
                        flex: 1 1 auto; min-height: 90px; max-height: 310px;
                        overflow-y: auto; padding-right: 3px;
                    }

                    .quest-pick {
                        display: flex; gap: 10px; padding: 10px 11px;
                        background: rgba(255, 255, 255, 0.035);
                        border-radius: 10px;
                        border: 1px solid rgba(255, 255, 255, 0.07);
                        cursor: pointer; transition: all 0.15s ease;
                        align-items: center; user-select: none; flex-shrink: 0;
                    }
                    .quest-pick:hover {
                        background: rgba(255, 255, 255, 0.065);
                        border-color: rgba(255, 255, 255, 0.14);
                    }
                    .quest-pick.checked {
                        background: rgba(255, 255, 255, 0.08);
                        border-color: rgba(255, 255, 255, 0.28);
                    }
                    .quest-pick.hidden { display: none !important; }

                    .qq-pick-icon {
                        width: 34px; height: 34px; border-radius: 9px; flex-shrink: 0;
                        display: flex; align-items: center; justify-content: center;
                        background: rgba(255, 255, 255, 0.07); color: #e4e4e7;
                    }

                    .native-cb {
                        appearance: none; width: 18px; height: 18px; margin: 0; flex-shrink: 0;
                        border: 1.5px solid rgba(255, 255, 255, 0.25);
                        border-radius: 5px; background: rgba(0, 0, 0, 0.25);
                        cursor: pointer; transition: 0.15s; display: grid; place-content: center;
                    }
                    .native-cb::before {
                        content: ''; width: 11px; height: 11px; opacity: 0; transition: 0.1s;
                        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='20 6 9 17 4 12'%3E%3C/polyline%3E%3C/svg%3E");
                        background-size: contain; background-repeat: no-repeat; background-position: center;
                    }
                    .native-cb:checked { background: #ffffff; border-color: #ffffff; }
                    .native-cb:checked::before { opacity: 1; }

                    .qq-badges-row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 3px; }
                    .qq-chip {
                        font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 5px;
                        background: rgba(255, 255, 255, 0.07); color: rgba(255, 255, 255, 0.72);
                        letter-spacing: 0.2px;
                    }
                    .qq-chip.enrolled { background: rgba(35, 165, 90, 0.16); color: #57f287; }

                    .picker-section-title {
                        font-size: 10.5px; font-weight: 700; color: rgba(255, 255, 255, 0.5);
                        margin: 4px 0 6px; text-transform: uppercase; letter-spacing: 0.6px; flex-shrink: 0;
                    }
                    .picker-options { display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; }
                    .questify-option, .qualquester-option, .orion-option {
                        display: flex; justify-content: space-between; align-items: center; gap: 10px;
                        background: rgba(255, 255, 255, 0.035);
                        padding: 9px 12px; border-radius: 10px;
                        border: 1px solid rgba(255, 255, 255, 0.07);
                    }
                    .questify-option-label, .qualquester-option-label, .orion-option-label {
                        font-size: 12.5px; font-weight: 600; color: #e4e6eb;
                        display: flex; flex-direction: column; gap: 2px;
                    }
                    .qq-opt-sub { font-size: 11px; font-weight: 400; color: rgba(255, 255, 255, 0.45); }

                    .native-toggle {
                        appearance: none; width: 38px; height: 20px; margin: 0; flex-shrink: 0;
                        background: rgba(255, 255, 255, 0.12); border-radius: 999px;
                        cursor: pointer; position: relative; transition: 0.2s;
                        border: 1px solid rgba(255, 255, 255, 0.12);
                    }
                    .native-toggle::after {
                        content: ''; position: absolute; top: 2px; left: 2px;
                        width: 14px; height: 14px; background: white; border-radius: 50%;
                        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); transition: 0.2s;
                    }
                    .native-toggle:checked { background: #ffffff; border-color: #ffffff; }
                    .native-toggle:checked::after { transform: translateX(18px); background: #111214; }

                    .picker-actions { display: flex; gap: 8px; padding-top: 4px; flex-shrink: 0; }
                    .quest-pick-btn {
                        flex: 1; padding: 9px 12px; border-radius: 10px;
                        font-size: 12.5px; font-weight: 700; cursor: pointer; transition: 0.15s;
                        display: flex; align-items: center; justify-content: center; gap: 6px;
                        font-family: inherit; color: #fff; border: 1px solid transparent;
                    }
                    .quest-pick-btn.start {
                        flex: 1.35;
                        background: #ffffff;
                        color: #111214;
                        box-shadow: 0 4px 16px rgba(255, 255, 255, 0.15);
                    }
                    .quest-pick-btn.start:hover:not(:disabled) { filter: brightness(1.1); transform: translateY(-1px); }
                    .quest-pick-btn.deselect {
                        background: rgba(255, 255, 255, 0.06);
                        border-color: rgba(255, 255, 255, 0.1);
                        color: rgba(255, 255, 255, 0.85);
                    }
                    .quest-pick-btn.deselect:hover:not(:disabled) { background: rgba(255, 255, 255, 0.11); }
                    .quest-pick-btn:disabled { opacity: 0.45; cursor: not-allowed; transform: none; }

                    /* Runner view */
                    .qq-overall-card {
                        background: rgba(255, 255, 255, 0.035);
                        border: 1px solid rgba(255, 255, 255, 0.07);
                        border-radius: 10px; padding: 9px 12px; flex-shrink: 0;
                    }
                    .qq-overall-top {
                        display: flex; justify-content: space-between; align-items: center;
                        font-size: 11.5px; font-weight: 700; color: #ffffff; margin-bottom: 6px;
                    }
                    .qq-overall-bar-bg {
                        width: 100%; height: 6px; border-radius: 999px;
                        background: rgba(255, 255, 255, 0.08); overflow: hidden;
                    }
                    .qq-overall-bar-fill {
                        height: 100%; border-radius: 999px;
                        background: linear-gradient(90deg, #a1a1aa, #ffffff);
                        transition: width 0.35s ease;
                    }

                    .task-card {
                        --state-color: #e4e4e7;
                        --icon-bg-opacity: 16%;
                        --icon-color: var(--state-color);

                        position: relative; overflow: hidden;
                        display: flex; flex-direction: column; gap: 8px;
                        padding: 10px 12px;
                        background: rgba(255, 255, 255, 0.035);
                        border-radius: 11px;
                        border: 1px solid rgba(255, 255, 255, 0.08);
                        transition: 0.25s; flex-shrink: 0;
                    }
                    .task-card.removing { animation: qqFadeOut 0.38s forwards; }
                    .task-card.done { --state-color: #3ba55c; --icon-bg-opacity: 100%; --icon-color: #fff; border-color: rgba(59, 165, 92, 0.32); }
                    .task-card.failed { --state-color: #f23f42; border-color: rgba(242, 63, 66, 0.35); }
                    .task-card.pending { --state-color: #faa61a; }
                    .task-card-main { display: flex; gap: 11px; align-items: center; }

                    .task-icon {
                        position: relative; width: 40px; height: 40px; border-radius: 50%; flex: 0 0 auto;
                        background-color: color-mix(in srgb, var(--state-color) var(--icon-bg-opacity), transparent);
                        display: flex; align-items: center; justify-content: center;
                    }
                    .task-card.running .task-icon::before {
                        content: ''; position: absolute; inset: 0; border-radius: 50%; z-index: 1;
                        background: conic-gradient(var(--state-color) 0% var(--p, 0%), rgba(255, 255, 255, 0.1) var(--p, 0%) 100%);
                        -webkit-mask-image: radial-gradient(circle at center, transparent 16px, black 17px);
                        mask-image: radial-gradient(circle at center, transparent 16px, black 17px);
                    }
                    .task-icon-inner { z-index: 2; color: var(--icon-color); display: flex; transition: filter 0.2s, opacity 0.2s; }
                    .task-card.running:hover .task-icon-inner { filter: blur(2px); opacity: 0.25; }
                    .task-icon-overlay {
                        position: absolute; inset: 0; z-index: 3;
                        display: flex; align-items: center; justify-content: center;
                        font-size: 10.5px; font-weight: 800; color: #ffffff;
                        opacity: 0; transition: opacity 0.2s; pointer-events: none;
                    }
                    .task-card.running:hover .task-icon-overlay { opacity: 1; }

                    .task-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; justify-content: center; }
                    .task-status-row { display: flex; align-items: center; gap: 6px; }
                    .task-status {
                        font-size: 9.5px; font-weight: 800; color: var(--state-color);
                        background: color-mix(in srgb, var(--state-color) 16%, transparent);
                        padding: 1px 6px; border-radius: 4px;
                        text-transform: uppercase; letter-spacing: 0.4px;
                    }
                    .task-pct-label { font-size: 10.5px; font-weight: 700; color: rgba(255, 255, 255, 0.65); font-variant-numeric: tabular-nums; }
                    .task-name { font-size: 13px; font-weight: 700; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.25; }
                    .task-meta { font-size: 11px; font-weight: 600; color: rgba(255, 255, 255, 0.55); display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; }
                    .task-actions { flex: 0 0 auto; display: flex; align-items: center; }

                    .task-bar-track {
                        width: 100%; height: 4px; border-radius: 999px;
                        background: rgba(255, 255, 255, 0.08); overflow: hidden;
                    }
                    .task-bar-fill {
                        height: 100%; border-radius: 999px;
                        background: var(--state-color);
                        transition: width 0.35s ease;
                    }

                    .claim-btn, .goto-btn {
                        padding: 6px 10px; border: none; border-radius: 8px;
                        font-size: 11px; font-weight: 700; cursor: pointer; transition: 0.15s;
                        white-space: nowrap; font-family: inherit; color: #fff;
                    }
                    .claim-btn { background: #23a55a; }
                    .claim-btn:hover:not(:disabled) { background: #1e8e4c; }
                    .claim-btn:disabled { opacity: 0.5; cursor: not-allowed; }
                    .claim-btn.failed { background: rgba(255, 255, 255, 0.12); color: #e4e6eb; }
                    .goto-btn { background: #ffffff; color: #111214; }
                    .goto-btn:hover:not(:disabled) { background: #e4e4e7; }

                    /* Log drawer */
                    #questify-logs-wrap, #qualquester-logs-wrap {
                        flex: 0 0 auto;
                        background: rgba(0, 0, 0, 0.28);
                        border-top: 1px solid rgba(255, 255, 255, 0.07);
                    }
                    .qq-logs-head {
                        display: flex; justify-content: space-between; align-items: center;
                        padding: 6px 14px; cursor: pointer;
                        font-size: 10.5px; font-weight: 700; text-transform: uppercase;
                        letter-spacing: 0.5px; color: rgba(255, 255, 255, 0.55);
                    }
                    .qq-logs-head:hover { color: #ffffff; }
                    .qq-logs-right { display: flex; align-items: center; gap: 8px; }
                    .qq-log-clear {
                        background: transparent; border: none; color: rgba(255, 255, 255, 0.45);
                        font-size: 10px; font-weight: 700; cursor: pointer; padding: 2px 6px; border-radius: 4px;
                    }
                    .qq-log-clear:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
                    #questify-logs, #qualquester-logs, #orion-logs {
                        padding: 6px 14px 10px;
                        font-family: 'Cascadia Code', 'Consolas', 'Monaco', monospace;
                        font-size: 11px; height: 104px; overflow-y: auto; scroll-behavior: smooth;
                    }
                    #questify-logs.collapsed, #qualquester-logs.collapsed { display: none; }
                    .log-item { margin-bottom: 4px; display: flex; gap: 7px; line-height: 1.38; align-items: flex-start; }
                    .log-ts { opacity: 0.42; min-width: 52px; font-size: 10px; flex-shrink: 0; }
                    .c-info { color: #e4e4e7; } .c-success { color: #57f287; } .c-err { color: #ff7376; } .c-warn { color: #fee75c; } .c-debug { color: #949ba4; }

                    .qq-empty-state {
                        text-align: center; padding: 24px 14px;
                        display: flex; flex-direction: column; align-items: center; gap: 10px;
                    }
                    .qq-empty-icon {
                        width: 48px; height: 48px; border-radius: 14px;
                        background: rgba(87, 242, 135, 0.14); color: #57f287;
                        display: flex; align-items: center; justify-content: center;
                    }
                    .qq-empty-icon.warn { background: rgba(250, 166, 26, 0.16); color: #fee75c; }
                    .qq-empty-icon.err { background: rgba(240, 71, 71, 0.16); color: #ff7376; }
                    .qq-empty-icon.info { background: rgba(255, 255, 255, 0.12); color: #ffffff; }
                    .qq-banner {
                        padding: 8px 10px; border-radius: 9px; font-size: 11px; line-height: 1.4;
                        display: flex; align-items: flex-start; gap: 8px;
                        background: rgba(250, 166, 26, 0.12);
                        border: 1px solid rgba(250, 166, 26, 0.34);
                        color: #ffe394;
                    }
                `;
                document.head.appendChild(style);

                this.root = document.createElement("div");
                this.root.id = "questify-ui";

                if (savedPrefs.pos && typeof savedPrefs.pos.left === "number" && typeof savedPrefs.pos.top === "number") {
                    const maxLeft = Math.max(12, window.innerWidth - 436);
                    const maxTop = Math.max(12, window.innerHeight - 80);
                    this.root.style.left = `${Math.max(12, Math.min(savedPrefs.pos.left, maxLeft))}px`;
                    this.root.style.top = `${Math.max(12, Math.min(savedPrefs.pos.top, maxTop))}px`;
                    this.root.style.right = "auto";
                }

                this.root.innerHTML = `
                    <div id="questify-head">
                        <span id="questify-title">
                            ${ICONS.ZENCORD}
                            <span class="qq-title-stack">
                                <span class="qq-title-row">
                                    <span>${CONFIG.NAME}</span>
                                    <span class="qq-ver-pill">${CONFIG.VERSION}</span>
                                </span>
                                <span class="dev-credit">by ZenCord</span>
                            </span>
                        </span>
                        <div id="questify-controls">
                            <span class="ctrl-btn ctrl-icon-btn" id="questify-refresh" title="Quests neu laden" style="display:none;">${ICONS.REFRESH}</span>
                            <span class="ctrl-btn ctrl-icon-btn" id="questify-opts" title="Optionen">${ICONS.OPT}</span>
                            <span class="ctrl-btn ctrl-icon-btn" id="questify-close" title="Minimieren">—</span>
                            <span class="ctrl-btn ctrl-stop" id="questify-stop" title="Questify beenden">${ICONS.STOP} STOP</span>
                        </div>
                    </div>
                    <div id="questify-body">
                        <div style="text-align:center; padding:28px; color:rgba(255,255,255,0.55); font-size:12.5px; font-weight:600;">Lade Quests &amp; Discord-Module...</div>
                    </div>
                    <div id="questify-logs-wrap">
                        <div class="qq-logs-head" id="questify-logs-toggle">
                            <span>Aktivitäts-Log <span id="questify-log-count" style="opacity:0.65;">(0)</span></span>
                            <span class="qq-logs-right">
                                <button type="button" class="qq-log-clear" id="questify-log-clear">Leeren</button>
                                <span id="questify-logs-chevron">${this.logsCollapsed ? "▲" : "▼"}</span>
                            </span>
                        </div>
                        <div id="questify-logs" class="${this.logsCollapsed ? "collapsed" : ""}"></div>
                    </div>
                `;
                document.body.appendChild(this.root);

                const head = document.getElementById("questify-head");

                this.collapsed = false;
                head.addEventListener("dblclick", e => {
                    if (e.target.closest(".ctrl-btn")) return;
                    this.toggleCollapse();
                });

                head.addEventListener("mousedown", e => {
                    if (e.target.closest(".ctrl-btn")) return;

                    head.classList.add("dragging");

                    const startX = e.clientX, startY = e.clientY;
                    const rect = this.root.getBoundingClientRect();
                    const initialLeft = rect.left, initialTop = rect.top;

                    this.root.style.left = `${initialLeft}px`;
                    this.root.style.top = `${initialTop}px`;
                    this.root.style.right = "auto";
                    e.preventDefault();

                    const onMouseMove = ev => {
                        const left = Math.max(8, Math.min(initialLeft + (ev.clientX - startX), window.innerWidth - this.root.offsetWidth - 8));
                        const top = Math.max(8, Math.min(initialTop + (ev.clientY - startY), window.innerHeight - 58));
                        this.root.style.left = `${left}px`;
                        this.root.style.top = `${top}px`;
                    };

                    const onMouseUp = () => {
                        head.classList.remove("dragging");
                        document.removeEventListener("mousemove", onMouseMove);
                        document.removeEventListener("mouseup", onMouseUp);
                        const finalRect = this.root.getBoundingClientRect();
                        savePrefs({ pos: { left: Math.round(finalRect.left), top: Math.round(finalRect.top) } });
                    };

                    document.addEventListener("mousemove", onMouseMove);
                    document.addEventListener("mouseup", onMouseUp);
                });

                const getEl = id => document.getElementById(id) || document.getElementById(id.replace("questify-", "qualquester-")) || document.getElementById(id.replace("questify-", "orion-"));

                getEl("questify-logs-toggle")?.addEventListener("click", e => {
                    if (e.target.closest("#questify-log-clear")) return;
                    this.logsCollapsed = !this.logsCollapsed;
                    savePrefs({ showLogs: !this.logsCollapsed });
                    const box = getEl("questify-logs");
                    const chev = getEl("questify-logs-chevron");
                    if (box) box.classList.toggle("collapsed", this.logsCollapsed);
                    if (chev) chev.textContent = this.logsCollapsed ? "▲" : "▼";
                });

                getEl("questify-log-clear")?.addEventListener("click", e => {
                    e.stopPropagation();
                    const box = getEl("questify-logs");
                    if (box) box.innerHTML = "";
                    this.logCount = 0;
                    const cnt = getEl("questify-log-count");
                    if (cnt) cnt.textContent = "(0)";
                });

                getEl("questify-refresh")?.addEventListener("click", async () => {
                    if (typeof this._onRefreshQuests === "function") {
                        const btn = getEl("questify-refresh");
                        btn?.classList.add("spinning");
                        try { await this._onRefreshQuests(); }
                        finally { btn?.classList.remove("spinning"); }
                    }
                });

                getEl("questify-body")?.addEventListener("click", async e => {
                    if (e.target.classList.contains("goto-btn")) {
                        if (Mods.Router) Mods.Router.transitionTo("/quest-home");
                        return;
                    }

                    if (e.target.classList.contains("claim-btn")) {
                        const btn = e.target;
                        if (btn.disabled) return;

                        const questId = btn.getAttribute("data-id");
                        const taskData = this.tasks.get(questId);
                        if (!taskData) return;

                        btn.innerText = "WARTE...";
                        btn.disabled = true;
                        btn.style.opacity = "0.5";

                        this.updateTask(questId, { ...taskData, claimState: "WAITING" });

                        try {
                            const claimRes = await Tasks.claimReward(questId);

                            if (claimRes?.body?.claimed_at) {
                                btn.innerText = "ABGEHOLT!";
                                this.log(`[Claim] Belohnung für "${taskData.name}" erfolgreich abgeholt!`, "success");

                                this.updateTask(questId, { ...taskData, status: "CLAIMED", claimable: false, claimState: null });
                                setTimeout(() => this.removeTask(questId), 2000);
                            } else {
                                this.log(`[Claim] Belohnung für "${taskData.name}" nicht bestätigt – bitte direkt in Discord abholen.`, "warn");
                                this.updateTask(questId, { ...taskData, claimState: "FAILED" });
                            }
                        } catch (err) {
                            this.log(`[Claim] Aktion erforderlich für "${taskData.name}" (ggf. Captcha in Discord).`, "warn");
                            this.updateTask(questId, { ...taskData, claimState: "FAILED" });
                        }
                    }
                });

                const closeBtn = getEl("questify-close");
                if (closeBtn) closeBtn.onclick = () => this.toggleCollapse();
                const stopBtn = getEl("questify-stop");
                if (stopBtn) stopBtn.onclick = () => this.shutdown();

                this._hotkey = e => (e.key === ">" || (e.shiftKey && e.key === ".")) && this.toggle();
                document.addEventListener("keydown", this._hotkey);

                getEl("questify-opts")?.addEventListener("click", () => {
                    if (this.collapsed) this.toggleCollapse();
                    const optsTab = document.querySelector('#questify-picker-form [data-tab="options"]');
                    const questsTab = document.querySelector('#questify-picker-form [data-tab="quests"]');
                    const panel = getEl("questify-options-panel");
                    if (panel && optsTab && questsTab) {
                        const open = panel.style.display === "none";
                        (open ? optsTab : questsTab).click();
                        return;
                    }
                    // If running live, allow toggling compact options sheet
                    if (panel) {
                        const open = panel.style.display === "none";
                        panel.style.display = open ? "" : "none";
                        getEl("questify-opts")?.classList.toggle("active", open);
                    }
                });

                this.startTicker();
            },

            toggleCollapse() {
                if (!this.root?.parentElement) return;
                this.collapsed = !this.collapsed;
                this.root.classList.toggle("collapsed", this.collapsed);
                const closeBtn = document.getElementById("questify-close") || document.getElementById("qualquester-close") || document.getElementById("orion-close");
                if (closeBtn) {
                    closeBtn.textContent = this.collapsed ? "+" : "—";
                    closeBtn.title = this.collapsed ? "Wiederherstellen" : "Minimieren";
                }
            },

            toggle() {
                if (!this.root?.parentElement) return;
                this.root.style.display = this.root.style.display === "none" ? "flex" : "none";
            },

            cleanupHooks() {
                if (this.tickerId) { clearInterval(this.tickerId); this.tickerId = null; }
                for (const cleanupFn of RUNTIME.cleanups) {
                    try { cleanupFn(); } catch (e) { this.log(`[Cleanup] ${e.message}`, "debug"); }
                }
                RUNTIME.cleanups.clear();
                Patcher.clean();
            },

            openLogs() {
                this.logsCollapsed = false;
                savePrefs({ showLogs: true });
                const box = document.getElementById("questify-logs") || document.getElementById("qualquester-logs") || document.getElementById("orion-logs");
                const chev = document.getElementById("questify-logs-chevron");
                if (box) box.classList.remove("collapsed");
                if (chev) chev.textContent = "▼";
            },

            setStopLabel(text) {
                const stopBtn = document.getElementById("questify-stop") || document.getElementById("qualquester-stop") || document.getElementById("orion-stop");
                if (stopBtn) stopBtn.innerHTML = `${ICONS.STOP} ${text}`;
            },

            shutdown() {
                if (this._shuttingDown) return;
                this._shuttingDown = true;
                RUNTIME.running = false;
                RUNTIME.userStopped = true;
                this.log("[System] Beende Questify und räume Hooks auf...", "warn");

                if (this._hotkey) { document.removeEventListener("keydown", this._hotkey); this._hotkey = null; }
                this.cleanupHooks();

                window.questifyLock = false;
                window.qualquesterLock = false;
                window.orionLock = false;

                const styles = document.getElementById("questify-styles") || document.getElementById("qualquester-styles") || document.getElementById("orion-styles");
                const { root } = this;
                setTimeout(() => {
                    if (styles?.parentElement) styles.remove();
                    if (root?.parentElement) root.remove();
                }, 260);
            },

            showStatusState({ tone = "info", title, message, showBack = true, showReload = false, onReload = null }) {
                return new Promise(resolve => {
                    const body = document.getElementById("questify-body") || document.getElementById("qualquester-body") || document.getElementById("orion-body");
                    const refreshBtn = document.getElementById("questify-refresh");
                    if (refreshBtn) refreshBtn.style.display = "inline-flex";
                    this._onRefreshQuests = async () => {
                        if (typeof onReload === "function") await onReload();
                        resolve("reload");
                    };

                    if (tone === "err" || tone === "warn") this.openLogs();
                    this.setStopLabel("SCHLIEßEN");

                    if (!body) return resolve("close");
                    const iconSvg = tone === "success" ? ICONS.CHECK : tone === "err" ? ICONS.STOP : tone === "warn" ? ICONS.CLOCK : ICONS.BOLT;
                    const primaryLabel = showReload ? `${ICONS.REFRESH} Neu laden` : (showBack ? "Zurück zu Quests" : `${ICONS.REFRESH} Neu laden`);
                    const primaryAction = showReload ? "reload" : "back";

                    body.innerHTML = `
                        <div class="qq-empty-state">
                            <div class="qq-empty-icon ${esc(tone)}">${iconSvg}</div>
                            <div style="font-size:15px; font-weight:800; color:#ffffff;">${esc(title)}</div>
                            <div style="font-size:12px; color:rgba(255,255,255,0.68); line-height:1.45; max-width:320px;">${esc(message)}</div>
                            <div class="picker-actions" style="width:100%; margin-top:6px;">
                                <button type="button" class="quest-pick-btn deselect" id="qq-status-primary">${primaryLabel}</button>
                                <button type="button" class="quest-pick-btn start" id="qq-status-close">Schließen</button>
                            </div>
                        </div>`;

                    document.getElementById("qq-status-primary")?.addEventListener("click", async () => {
                        if (typeof onReload === "function") await onReload();
                        this.setStopLabel("STOP");
                        resolve(primaryAction);
                    });
                    document.getElementById("qq-status-close")?.addEventListener("click", () => resolve("close"));
                });
            },

            showEmptyState(hasAnyQuests, onReload) {
                return this.showStatusState({
                    tone: hasAnyQuests ? "success" : "info",
                    title: hasAnyQuests ? "Alle verfügbaren Quests erledigt!" : "Keine offenen Quests gefunden",
                    message: hasAnyQuests
                        ? "Alle kompatiblen Quests auf diesem Account sind aktuell abgeschlossen."
                        : "Discord hat aktuell keine neuen Quests gemeldet. Du kannst sie jederzeit neu laden.",
                    showBack: false,
                    showReload: true,
                    onReload
                });
            },

            _getPct(t) {
                if (t.done) return 100;
                if (t.pending || t.failed || !t.max) return 0;
                return Math.min(100, (t.cur / t.max) * 100);
            },

            SERVER_DRIVEN: ["GAME", "STREAM"],

            startTicker() {
                if (this.tickerId) clearInterval(this.tickerId);
                this.tickerId = setInterval(() => {
                    if (!RUNTIME.running) return clearInterval(this.tickerId);
                    for (const [id, task] of this.tasks.entries()) {
                        if (task.status !== "RUNNING" || task.type === "ACHIEVEMENT") continue;

                        let cur;
                        if (this.SERVER_DRIVEN.includes(task.type)) {
                            if (task.serverAt == null) continue;
                            cur = Math.min(task.serverCur + (Date.now() - task.serverAt) / 1000, task.max);
                        } else {
                            cur = Math.min(task.cur + 1, task.max);
                        }
                        this.updateTask(id, { cur });
                    }
                }, 1000);
            },

            updateTask(id, data) {
                const oldData = this.tasks.get(id);
                const isPending = data.status === "PENDING" || data.status === "QUEUE";
                const isDone = data.status === "COMPLETED" || data.status === "CLAIMED";
                const isFailed = data.status === "FAILED";

                const newData = { ...oldData, ...data, done: isDone, pending: isPending, failed: isFailed };
                this.tasks.set(id, newData);

                if (oldData && oldData.status === newData.status && oldData.removing === newData.removing &&
                    oldData.claimable === newData.claimable && oldData.claimState === newData.claimState &&
                    oldData.actionRequired === newData.actionRequired) {
                    const card = document.getElementById(`questify-task-${esc(id)}`) || document.getElementById(`qualquester-task-${esc(id)}`) || document.getElementById(`orion-task-${esc(id)}`);
                    if (card) {
                        const pct = this._getPct(newData);
                        const iconContainer = card.querySelector(".task-icon");
                        if (iconContainer) iconContainer.style.setProperty("--p", `${pct}%`);

                        const overlay = card.querySelector(".task-icon-overlay");
                        if (overlay) overlay.textContent = `${Math.floor(pct)}%`;

                        const pctLbl = card.querySelector(".task-pct-label");
                        if (pctLbl) pctLbl.textContent = `${Math.floor(pct)}%`;

                        const barFill = card.querySelector(".task-bar-fill");
                        if (barFill) barFill.style.width = `${pct}%`;

                        const progressText = card.querySelector(".progress-text");
                        if (progressText) {
                            if (newData.type === "ACHIEVEMENT") {
                                progressText.textContent = `${Math.min(Math.floor(newData.cur), newData.max)} / ${newData.max}`;
                            } else {
                                const rem = Math.max(0, newData.max - Math.floor(newData.cur));
                                progressText.textContent = `${fmtDuration(newData.cur)} / ${fmtDuration(newData.max)}${rem > 0 ? ` · noch ${fmtDuration(rem)}` : ""}`;
                            }
                        }

                        this._updateOverallBar();
                        return;
                    }
                }
                this.render();
            },

            _updateOverallBar() {
                const fill = document.getElementById("qq-overall-fill");
                const lbl = document.getElementById("qq-overall-label");
                if (!fill || !lbl || !this.tasks.size) return;
                const list = [...this.tasks.values()];
                const doneCount = list.filter(t => t.done).length;
                const avgPct = list.reduce((sum, t) => sum + this._getPct(t), 0) / list.length;
                fill.style.width = `${avgPct.toFixed(1)}%`;
                lbl.textContent = `${doneCount} / ${list.length} abgeschlossen · ${Math.round(avgPct)}%`;
            },

            removeTask(id) {
                if (this.tasks.has(id)) {
                    this.tasks.get(id).removing = true;
                    this.render();
                    setTimeout(() => { this.tasks.delete(id); this.render(); }, 420);
                }
            },

            log(msg, type = "info") {
                const colors = { info: "#e4e4e7", success: "#3BA55C", warn: "#faa61a", err: "#f04747", debug: "#999" };
                console.log(`%c[QUESTIFY] %c${msg}`, `color: ${CONFIG.THEME}; font-weight: bold;`, `color: ${colors[type] || colors.info}`);
                try {
                    const box = document.getElementById("questify-logs") || document.getElementById("qualquester-logs") || document.getElementById("orion-logs");
                    if (box && type !== "debug") {
                        const el = document.createElement("div"); el.className = `log-item c-${type}`;
                        el.innerHTML = `<span class="log-ts">${new Date().toLocaleTimeString().split(" ")[0]}</span><span>${esc(msg)}</span>`;
                        box.appendChild(el); box.scrollTop = box.scrollHeight;
                        while (box.children.length > CONFIG.MAX_LOG_ITEMS) box.firstChild.remove();
                        this.logCount = box.children.length;
                        const cnt = document.getElementById("questify-log-count");
                        if (cnt) cnt.textContent = `(${this.logCount})`;
                    }
                } catch (e) { console.debug("[Logger] DOM error:", e.message); }
            },

            render() {
                if (document.getElementById("questify-picker-form") || document.getElementById("qualquester-picker-form") || document.getElementById("orion-picker-form")) return;
                const body = document.getElementById("questify-body") || document.getElementById("qualquester-body") || document.getElementById("orion-body");
                if (!body) return;
                const refreshBtn = document.getElementById("questify-refresh");
                if (refreshBtn) refreshBtn.style.display = "none";

                if (!this.tasks.size) return body.innerHTML = "<div style=\"text-align:center; padding:28px; color:rgba(255,255,255,0.5); font-size:13px;\">Warte auf Quests...</div>";

                const sorted = [...this.tasks.entries()].sort((a, b) => {
                    const ta = a[1], tb = b[1];
                    if (ta.done !== tb.done) return ta.done ? 1 : -1;
                    if (ta.failed !== tb.failed) return ta.failed ? 1 : -1;
                    if (ta.pending !== tb.pending) return ta.pending ? 1 : -1;
                    if (!ta.done && !ta.pending && !tb.done && !tb.pending) {
                        const pctA = ta.max ? ta.cur / ta.max : 0;
                        const pctB = tb.max ? tb.cur / tb.max : 0;
                        return pctB - pctA;
                    }
                    return 0;
                });

                const list = sorted.map(x => x[1]);
                const doneCount = list.filter(t => t.done).length;
                const avgPct = list.reduce((sum, t) => sum + this._getPct(t), 0) / list.length;

                const overallHtml = `
                    <div class="qq-overall-card">
                        <div class="qq-overall-top">
                            <span>Gesamtfortschritt</span>
                            <span id="qq-overall-label">${doneCount} / ${list.length} abgeschlossen · ${Math.round(avgPct)}%</span>
                        </div>
                        <div class="qq-overall-bar-bg">
                            <div class="qq-overall-bar-fill" id="qq-overall-fill" style="width:${avgPct.toFixed(1)}%"></div>
                        </div>
                    </div>`;

                const cardsHtml = sorted.map(([id, t]) => {
                    const pct = this._getPct(t).toFixed(1);
                    const icon =
                        t.done ? ICONS.CHECK :
                        t.failed ? ICONS.STOP :
                        t.pending ? ICONS.CLOCK :
                        t.type === "VIDEO" ? ICONS.VIDEO :
                        t.type === "ACHIEVEMENT" ? ICONS.ACTIVITY :
                        t.type?.includes("GAME") ? ICONS.GAME :
                        t.type?.includes("STREAM") ? ICONS.STREAM :
                        ICONS.BOLT;

                    let statusText = t.status === "CLAIMED" ? "ABGEHOLT" : t.done ? "FERTIG" : t.pending ? "WARTESCHLANGE" : t.failed ? "ABGEBROCHEN" : "LÄUFT";
                    let progressLabel = t.pending ? "In Warteschlange" : t.failed ? "Fehlgeschlagen" : t.type || "Quest";

                    let actionBtn = "";

                    if (t.claimable) {
                        if (t.claimState === "WAITING") actionBtn = "<button class=\"claim-btn\" disabled>WARTE...</button>";
                        else if (t.claimState === "FAILED") actionBtn = "<button class=\"claim-btn failed\" disabled>AKTION NÖTIG</button>";
                        else actionBtn = `<button class="claim-btn" data-id="${esc(id)}">ABHOLEN</button>`;
                    } else if (t.actionRequired === "ENROLL") {
                        statusText = "AKTION NÖTIG"; progressLabel = "Quest in Discord annehmen";
                        actionBtn = "<button class=\"goto-btn\">ZU QUESTS</button>";
                    } else if (t.type === "ACHIEVEMENT" && t.status === "RUNNING") {
                        statusText = "AKTION NÖTIG"; progressLabel = "Bitte manuell abschließen";
                        actionBtn = "<button class=\"goto-btn\">ZU QUESTS</button>";
                    }

                    const stateClass = t.done ? "done" : t.failed ? "failed" : t.pending ? "pending" : "running";
                    const removingClass = t.removing ? "removing" : "";

                    let taskMetaHtml = "";
                    if (!t.done) {
                        let rightText = "";
                        if (!actionBtn) {
                            if (t.type === "ACHIEVEMENT") {
                                rightText = `<span class="progress-text">${Math.min(Math.floor(t.cur), t.max)} / ${t.max}</span>`;
                            } else {
                                const rem = Math.max(0, t.max - Math.floor(t.cur));
                                rightText = `<span class="progress-text">${fmtDuration(t.cur)} / ${fmtDuration(t.max)}${rem > 0 ? ` · noch ${fmtDuration(rem)}` : ""}</span>`;
                            }
                        }
                        taskMetaHtml = `
                        <div class="task-meta">
                            <span>${progressLabel}</span>
                            ${rightText}
                        </div>`;
                    }

                    return `
                    <div id="questify-task-${esc(id)}" class="task-card ${stateClass} ${removingClass}">
                        <div class="task-card-main">
                            <div class="task-icon" style="--p: ${pct}%">
                                <div class="task-icon-inner">${icon}</div>
                                ${stateClass === "running" ? `<div class="task-icon-overlay">${Math.floor(pct)}%</div>` : ""}
                            </div>
                            <div class="task-info">
                                <div class="task-status-row">
                                    <span class="task-status">${statusText}</span>
                                    ${stateClass === "running" ? `<span class="task-pct-label">${Math.floor(pct)}%</span>` : ""}
                                </div>
                                <div class="task-name" title="${esc(t.name)}">${esc(t.name)}</div>
                                ${taskMetaHtml}
                            </div>
                            ${actionBtn ? `<div class="task-actions">${actionBtn}</div>` : ""}
                        </div>
                        <div class="task-bar-track">
                            <div class="task-bar-fill" style="width:${pct}%"></div>
                        </div>
                    </div>`;
                }).join("");

                body.innerHTML = overallHtml + cardsHtml;
            },

            showQuestPicker(quests) {
                return new Promise(resolve => {
                    const body = document.getElementById("questify-body") || document.getElementById("qualquester-body") || document.getElementById("orion-body");
                    const refreshBtn = document.getElementById("questify-refresh");
                    if (refreshBtn) refreshBtn.style.display = "inline-flex";
                    this.setStopLabel("STOP");

                    const closePicker = data => {
                        if (refreshBtn) refreshBtn.style.display = "none";
                        document.getElementById("questify-opts")?.classList.remove("active");
                        if (body) { body.classList.remove("picker-mode"); body.innerHTML = ""; }
                        resolve(data);
                    };

                    this._onRefreshQuests = () => closePicker({ refresh: true });

                    if (!body) return closePicker({ selectedQuests: new Set(), autoEnroll: false, autoClaim: false, hideActivity: false, playSound: false, randomDelay: false });

                    const items = [];
                    const rewardTypes = new Map();
                    const questTypes = new Set();
                    const boosted = canUseMoreQuestOrbs();

                    const REWARD_META = {
                        1: { label: "In-Game", color: "#f59e0b" },
                        3: { label: "Avatar-Deko", color: "#c084fc" },
                        4: { label: "Orbs", color: "#818cf8" }
                    };
                    const REWARD_FALLBACK = { label: "Sonstiges", color: "#949ba4" };
                    const TYPE_LABELS = { VIDEO: "Video", GAME: "Spiel", STREAM: "Stream", ACTIVITY: "Aktivität", ACHIEVEMENT: "Erfolg" };

                    quests.forEach(q => {
                        const cfg = selectTaskConfig(q.config);
                        if (!cfg?.tasks) return;

                        const typeData = Tasks.detectType(cfg, q.config?.application?.id);
                        if (!typeData) return;
                        if (!SYS.IS_DESKTOP && (typeData.type === "GAME" || typeData.type === "STREAM")) return;

                        const rw = q.config?.rewardsConfig?.rewards?.[0];
                        const orbs = orbReward(q.config);
                        const rewardType = orbs ? 4 : (rw?.type ?? 0);
                        const rewardText = rw?.messages?.name ?? "Belohnung";

                        const meta = REWARD_META[rewardType] ?? REWARD_FALLBACK;

                        const displayType = typeData.type === "WATCH_VIDEO" ? "VIDEO" : typeData.type;
                        questTypes.add(displayType);

                        if (!rewardTypes.has(rewardType)) {
                            rewardTypes.set(rewardType, { label: meta.label, count: 0, type: rewardType, color: meta.color });
                        }
                        rewardTypes.get(rewardType).count++;

                        items.push({
                            id: q.id,
                            name: q.config?.messages?.questName ?? "Unbekannte Quest",
                            appName: q.config?.application?.name ?? "",
                            type: displayType,
                            typeLabel: TYPE_LABELS[displayType] ?? displayType,
                            targetLabel: fmtTargetShort(typeData.target, displayType),
                            enrolled: Boolean(q.userStatus?.enrolledAt),
                            rewardType,
                            rewardText,
                            orbs: orbPayout(orbs, boosted),
                            orbText: fmtOrbs(orbs, boosted),
                            color: meta.color
                        });
                    });

                    if (!items.length) return closePicker({ emptyUnsupported: true, selectedQuests: new Set(), autoEnroll: RUNTIME.autoEnroll, autoClaim: RUNTIME.autoClaim, hideActivity: RUNTIME.hideActivity, playSound: RUNTIME.playSound, randomDelay: RUNTIME.randomDelay });

                    const blockedUntil = enrollmentBlockedUntil();
                    const blockBannerHtml = blockedUntil
                        ? `<div class="qq-banner">${ICONS.CLOCK}<div><strong>Neue Anmeldungen pausiert:</strong> Discord blockiert neue Quest-Annahmen auf diesem Account bis <strong>${esc(blockedUntil.toLocaleString())}</strong>. Bereits aktive Quests laufen normal weiter.</div></div>`
                        : "";

                    const iconForType = t =>
                        t === "VIDEO" ? ICONS.VIDEO :
                        t === "ACHIEVEMENT" ? ICONS.ACTIVITY :
                        t === "STREAM" ? ICONS.STREAM :
                        t === "ACTIVITY" ? ICONS.ACTIVITY :
                        ICONS.GAME;

                    const buildCard = q => `
                        <label class="quest-pick checked" data-rt="${q.rewardType}" data-qt="${q.type}" data-orbs="${q.orbs}" data-search="${esc((q.name + " " + q.appName + " " + q.rewardText + " " + q.typeLabel).toLowerCase())}">
                            <input type="checkbox" name="quests" value="${q.id}" class="native-cb" checked>
                            <div class="qq-pick-icon" style="color:${q.color}; background:color-mix(in srgb, ${q.color} 15%, transparent);">${iconForType(q.type)}</div>
                            <div class="task-info">
                                <div class="task-name" title="${esc(q.name)}">${esc(q.name)}</div>
                                <div class="qq-badges-row">
                                    <span class="qq-chip">${esc(q.typeLabel)} · ${esc(q.targetLabel)}</span>
                                    <span class="qq-chip" style="color:${q.color}; background:color-mix(in srgb, ${q.color} 14%, transparent);">${esc(q.orbText || q.rewardText)}</span>
                                    ${q.enrolled ? `<span class="qq-chip enrolled">Aktiv</span>` : ""}
                                </div>
                            </div>
                        </label>`;

                    const buildToggle = (name, label, sub, isChecked) => `
                        <div class="questify-option">
                            <span class="questify-option-label">
                                <span>${label}</span>
                                <span class="qq-opt-sub">${sub}</span>
                            </span>
                            <input type="checkbox" name="${name}" class="native-toggle" ${isChecked ? "checked" : ""}>
                        </div>`;

                    body.innerHTML = `
                        <form id="questify-picker-form">
                            <div class="qq-stats-row">
                                <div class="qq-stat-card">
                                    <span class="qq-stat-label">${ICONS.ORB} Account-Orbs</span>
                                    <span class="qq-stat-val accent" id="qq-balance-val">Lädt...</span>
                                </div>
                                <div class="qq-stat-card">
                                    <span class="qq-stat-label">${ICONS.BOLT} Ausgewählt</span>
                                    <span class="qq-stat-val" id="qq-selected-val">${items.length} Quests</span>
                                </div>
                            </div>

                            <div class="qq-tabs">
                                <button type="button" class="qq-tab-btn active" data-tab="quests">Quests (${items.length})</button>
                                <button type="button" class="qq-tab-btn" data-tab="options">Optionen</button>
                            </div>

                            <div id="questify-quests-pane" style="display:flex; flex-direction:column; gap:8px; min-height:0; flex:1;">
                                ${blockBannerHtml}
                                <div class="qq-search-wrap">
                                    <span class="qq-search-icon">${ICONS.SEARCH}</span>
                                    <input type="text" id="qq-search-input" class="qq-search-input" placeholder="Quests oder Spielnamen suchen...">
                                </div>

                                ${(rewardTypes.size > 1 || questTypes.size > 1) ? `
                                    <div class="reward-filters">
                                        ${[...rewardTypes.values()].map(rt => `<button type="button" class="reward-filter" data-rt="${rt.type}" style="color: ${rt.color}; border-color: color-mix(in srgb, ${rt.color} 45%, transparent);">${rt.label} (${rt.count})</button>`).join("")}
                                        ${[...questTypes].map(t => `<button type="button" class="type-filter" data-qt="${t}">${TYPE_LABELS[t] ?? t}</button>`).join("")}
                                    </div>
                                ` : ""}

                                <div id="questify-quest-list" class="picker-quest-list">${items.map(buildCard).join("")}
                                    <div id="questify-no-quests" style="display: none; margin: auto; padding: 24px 0; text-align: center; color: rgba(255,255,255,0.45); font-size: 12px; font-weight: 600;">
                                        Keine passenden Quests gefunden
                                    </div>
                                </div>

                                <div class="picker-actions">
                                    <button type="button" class="quest-pick-btn deselect" id="select-all-btn">Alle abwählen</button>
                                    <button type="submit" class="quest-pick-btn start" id="start-btn">${ICONS.BOLT} <span id="start-btn-text">Starten (${items.length})</span></button>
                                </div>
                            </div>

                            <div id="questify-options-panel" style="display:none;">
                                <div class="picker-section-title">Automatisierung</div>
                                <div class="picker-options">
                                    ${buildToggle("autoEnroll", "Quests automatisch annehmen", "Tritt ausgewählten Quests vor dem Start bei", RUNTIME.autoEnroll)}
                                    ${buildToggle("autoClaim", "Belohnungen automatisch abholen", "Versucht fertige Quests direkt zu claimen", RUNTIME.autoClaim)}
                                    ${buildToggle("hideActivity", "Aktivität beim Farmen verbergen", "Schaltet 'Aktuelles Spiel anzeigen' temporär aus", RUNTIME.hideActivity)}
                                    ${buildToggle("playSound", "Abschluss-Sound abspielen", "Kurzer Signalton wenn eine Quest fertig ist", RUNTIME.playSound)}
                                    ${buildToggle("randomDelay", "Zufällige Pause (1–30 Min.)", "Fügt zwischen Zyklen zufällige Wartezeiten ein", RUNTIME.randomDelay)}
                                </div>
                            </div>
                        </form>`;

                    const form = document.getElementById("questify-picker-form");
                    const questsPane = document.getElementById("questify-quests-pane");
                    const optsPanel = document.getElementById("questify-options-panel");
                    const selectAllBtn = document.getElementById("select-all-btn");
                    const startBtn = document.getElementById("start-btn");
                    const searchInput = document.getElementById("qq-search-input");

                    const getVisibleCheckboxes = () => Array.from(form.querySelectorAll('.quest-pick input[type="checkbox"]'))
                        .filter(cb => !cb.closest(".quest-pick").classList.contains("hidden"));

                    const syncUI = () => {
                        const visibleCbs = getVisibleCheckboxes();
                        const checkedCbs = visibleCbs.filter(cb => cb.checked);
                        const totalChecked = checkedCbs.length;

                        form.querySelectorAll(".quest-pick").forEach(label => {
                            const cb = label.querySelector('input[type="checkbox"]');
                            label.classList.toggle("checked", Boolean(cb?.checked));
                        });

                        const selectedVal = document.getElementById("qq-selected-val");
                        if (selectedVal) {
                            const orbs = checkedCbs.reduce((total, cb) => total + (Number(cb.closest(".quest-pick")?.getAttribute("data-orbs")) || 0), 0);
                            const qTxt = `${totalChecked} Quest${totalChecked === 1 ? "" : "s"}`;
                            selectedVal.textContent = orbs > 0 ? `${qTxt} · +${orbs} Orbs` : qTxt;
                        }

                        const startBtnText = document.getElementById("start-btn-text");
                        if (startBtnText) startBtnText.textContent = `Starten (${totalChecked})`;
                        startBtn.disabled = totalChecked === 0;

                        if (visibleCbs.length === 0) {
                            selectAllBtn.disabled = true;
                            selectAllBtn.textContent = "Alle auswählen";
                        } else {
                            selectAllBtn.disabled = false;
                            selectAllBtn.textContent = visibleCbs.every(cb => cb.checked) ? "Alle abwählen" : "Alle auswählen";
                        }

                        const noQuestsMsg = document.getElementById("questify-no-quests");
                        if (noQuestsMsg) {
                            noQuestsMsg.style.display = visibleCbs.length === 0 ? "block" : "none";
                        }
                    };

                    form.querySelectorAll(".qq-tab-btn").forEach(btn => {
                        btn.addEventListener("click", () => {
                            const tab = btn.getAttribute("data-tab");
                            form.querySelectorAll(".qq-tab-btn").forEach(b => b.classList.toggle("active", b === btn));
                            const showOpts = tab === "options";
                            questsPane.style.display = showOpts ? "none" : "flex";
                            optsPanel.style.display = showOpts ? "block" : "none";
                            document.getElementById("questify-opts")?.classList.toggle("active", showOpts);
                        });
                    });

                    form.addEventListener("change", e => {
                        if (e.target.name === "quests") {
                            syncUI();
                        } else if (["autoEnroll", "autoClaim", "hideActivity", "playSound", "randomDelay"].includes(e.target.name)) {
                            RUNTIME[e.target.name] = e.target.checked;
                            savePrefs({ [e.target.name]: e.target.checked });
                        }
                    });

                    const activeRewards = new Set([...rewardTypes.keys()].map(String));
                    const activeTypes = new Set([...questTypes]);
                    let searchTerm = "";

                    const applyFilters = () => {
                        form.querySelectorAll(".quest-pick").forEach(el => {
                            const rt = el.getAttribute("data-rt");
                            const qt = el.getAttribute("data-qt");
                            const hay = el.getAttribute("data-search") || "";
                            const okSearch = !searchTerm || hay.includes(searchTerm);
                            el.classList.toggle("hidden", !(activeRewards.has(rt) && activeTypes.has(qt) && okSearch));
                        });
                        syncUI();
                    };

                    searchInput?.addEventListener("input", e => {
                        searchTerm = (e.target.value || "").trim().toLowerCase();
                        applyFilters();
                    });

                    const FILTER_KINDS = [
                        { cls: "reward-filter", attr: "data-rt", set: activeRewards },
                        { cls: "type-filter", attr: "data-qt", set: activeTypes }
                    ];

                    form.addEventListener("click", e => {
                        const kind = FILTER_KINDS.find(k => e.target.classList.contains(k.cls));
                        if (kind) {
                            e.preventDefault();
                            const value = e.target.getAttribute(kind.attr);
                            e.target.classList.toggle("off");
                            if (e.target.classList.contains("off")) kind.set.delete(value);
                            else kind.set.add(value);
                            applyFilters();
                            return;
                        }

                        if (e.target.id === "select-all-btn") {
                            e.preventDefault();
                            const visibleCbs = getVisibleCheckboxes();
                            if (visibleCbs.length === 0) return;

                            const shouldCheck = !visibleCbs.every(cb => cb.checked);
                            visibleCbs.forEach(cb => { cb.checked = shouldCheck; });
                            syncUI();
                        }
                    });

                    form.addEventListener("submit", e => {
                        e.preventDefault();

                        const selected = getVisibleCheckboxes().filter(cb => cb.checked);
                        if (selected.length === 0) return;

                        const data = new FormData(form);

                        closePicker({
                            selectedQuests: new Set(selected.map(cb => cb.value)),
                            autoEnroll: data.has("autoEnroll"),
                            autoClaim: data.has("autoClaim"),
                            hideActivity: data.has("hideActivity"),
                            playSound: data.has("playSound"),
                            randomDelay: data.has("randomDelay")
                        });
                    });

                    body.classList.add("picker-mode");
                    syncUI();

                    readOrbBalance()
                        .then(balance => {
                            const el = document.getElementById("qq-balance-val");
                            if (balance === null) {
                                if (el) el.textContent = "—";
                                return;
                            }
                            if (el) el.textContent = `${balance.toLocaleString("de-DE")} Orbs`;
                        })
                        .catch(e => {
                            const el = document.getElementById("qq-balance-val");
                            if (el) el.textContent = "Unbekannt";
                            Logger.log(`[System] Orb-Guthaben konnte nicht gelesen werden: ${e?.message ?? e}`, "warn");
                        });
                });
            }
        };

        /* ── request queue ──────────────────────────────────────────── */

        const Traffic = {
            queue: [], processing: false,

            async enqueue(url, body) {
                if (!RUNTIME.running) return Promise.reject(new Error("Stopped"));
                return new Promise((resolve, reject) => {
                    this.queue.push({ url, body, resolve, reject, attempts: 0 });
                    this.process();
                });
            },

            async process() {
                if (this.processing || this.queue.length === 0) return;
                this.processing = true;

                while (this.queue.length > 0) {
                    if (!RUNTIME.running) {
                        this.queue.forEach(req => req.reject(new Error("Shutdown")));
                        this.queue = [];
                        this.processing = false;
                        return;
                    }

                    const req = this.queue.shift();
                    try {
                        const api = Mods.API || (window as any).Vencord?.Webpack?.Common?.RestAPI;
                        const postFn = api?.post || api?.default?.post;
                        if (typeof postFn !== "function") throw new Error("API.post is not available");
                        const res = await postFn.call(api, { url: req.url, body: req.body });
                        req.resolve(res);
                    } catch (e) {
                        const err = ErrorHandler.classify(e);

                        if (err.isRetryable && req.attempts < SYS.MAX_RETRIES) {
                            req.attempts++;
                            const delay = (e.body?.retry_after ?? Math.pow(2, req.attempts)) * 1000;
                            const isGlobal = e.body?.global === true;

                            Logger.log(`[Network] Retry ${req.attempts}/${SYS.MAX_RETRIES} in ${(delay / 1000).toFixed(1)}s (HTTP ${err.status})`, "warn");

                            const retryJitter = rnd(200, 800);

                            if (isGlobal) {
                                this.queue.unshift(req);
                                await sleep(delay + retryJitter);
                            } else {
                                setTimeout(() => {
                                    if (RUNTIME.running) {
                                        this.queue.push(req);
                                        this.process();
                                    } else {
                                        req.reject(new Error("Shutdown"));
                                    }
                                }, delay + retryJitter);
                            }
                        } else if (err.isClientError) {
                            Logger.log(`[Network] HTTP ${err.status}: ${req.url}`, "debug");
                            req.reject(e);
                        } else {
                            Logger.log(`[Network] Request to ${req.url} failed: ${err.message}`, "err");
                            req.reject(e);
                        }
                    }

                    await sleep(rnd(1200, 1800));
                }
                this.processing = false;
            }
        };

        /* ── store patching ─────────────────────────────────────────── */

        let Mods = {};

        const Patcher = {
            games: [], real: {}, active: false,
            savedShowCurrentGame: null,
            _unhide: null,

            PATCHED: ["getRunningGames", "getGameForPID", "getVisibleGame", "getVisibleRunningGames",
                      "getRunningDiscordApplicationIds", "getCandidateGames"],

            init(Store) {
                if (!Store) return;
                this.real = {};
                for (const name of this.PATCHED) {
                    if (typeof Store[name] === "function") this.real[name] = Store[name];
                }
                const absent = this.PATCHED.filter(n => !this.real[n]);
                if (absent.length) Logger.log(`[Patcher] Store lacks ${absent.join(", ")}, not patching those.`, "debug");
            },

            toggle(on) {
                const S = Mods.RunStore;
                const { real } = this;

                if (on && !this.active) {
                    S.getRunningGames = () => [...real.getRunningGames.call(S), ...this.games];
                    S.getGameForPID = pid => this.games.find(g => g.pid === pid) || real.getGameForPID.call(S, pid);

                    if (real.getVisibleGame) S.getVisibleGame = () => this.games[0] ?? real.getVisibleGame.call(S);
                    if (real.getVisibleRunningGames) S.getVisibleRunningGames = () => [...real.getVisibleRunningGames.call(S), ...this.games];
                    if (real.getCandidateGames) S.getCandidateGames = () => [...real.getCandidateGames.call(S), ...this.games];
                    if (real.getRunningDiscordApplicationIds) {
                        S.getRunningDiscordApplicationIds = () => {
                            const ids = real.getRunningDiscordApplicationIds.call(S);
                            const ours = this.games.map(g => String(g.id));
                            return ids instanceof Set ? new Set([...ids, ...ours]) : [...(ids ?? []), ...ours];
                        };
                    }
                    this.active = true;
                } else if (!on && this.active) {
                    for (const [name, fn] of Object.entries(real)) S[name] = fn;
                    this.active = false;
                }
            },

            syncPresenceSuppression() {
                const setting = Mods.ShowCurrentGame;
                const shouldSuppress = RUNTIME.hideActivity && this.games.length > 0;

                if (!setting) {
                    if (shouldSuppress) Logger.log("[Patcher] status.showCurrentGame not found, cannot hide activity.", "warn");
                    return;
                }

                if (shouldSuppress && this.savedShowCurrentGame === null) {
                    try {
                        this.savedShowCurrentGame = setting.getSetting() !== false;
                        if (this.savedShowCurrentGame) {
                            Promise.resolve(setting.updateSetting(false)).catch(e =>
                                Logger.log(`[Patcher] Could not turn showCurrentGame off, activity stays visible: ${e.message}`, "warn"));
                            this._unhide = () => { try { setting.updateSetting(true); } catch (_) { } };
                            window.addEventListener("pagehide", this._unhide);
                            Logger.log('[Patcher] Your "Display current activity as a status message" setting is off while quests run. STOP puts it back.', "warn");
                        }
                    } catch (e) {
                        this.savedShowCurrentGame = null;
                        Logger.log(`[Patcher] showCurrentGame read failed, cannot hide activity: ${e.message}`, "warn");
                    }
                } else if (!shouldSuppress && this.savedShowCurrentGame !== null) {
                    const restore = this.savedShowCurrentGame;
                    this.savedShowCurrentGame = null;
                    if (this._unhide) { window.removeEventListener("pagehide", this._unhide); this._unhide = null; }
                    if (restore) {
                        try {
                            Promise.resolve(setting.updateSetting(true)).catch(e =>
                                Logger.log(`[Patcher] Failed to restore showCurrentGame: ${e.message}`, "err"));
                        } catch (e) {
                            Logger.log(`[Patcher] Failed to restore showCurrentGame: ${e.message}`, "err");
                        }
                    }
                }
            },

            add(g) {
                if (this.games.some(x => x.pid === g.pid)) return;
                this.games.push(g);
                this.toggle(true);
                this.syncPresenceSuppression();
                this.dispatch([g], []);
                this.rpc(g);
            },

            remove(g) {
                const before = this.games.length;
                this.games = this.games.filter(x => x.pid !== g.pid);
                if (this.games.length === before) return;

                this.dispatch([], [g]);
                this.syncPresenceSuppression();
                if (!this.games.length) {
                    this.toggle(false);
                    this.rpc(null);
                } else {
                    this.rpc(this.games[0]);
                }
            },

            dispatch(added, removed) {
                Mods.Dispatcher?.dispatch({
                    type: CONST.EVT.GAME,
                    added,
                    removed,
                    games: Mods.RunStore.getRunningGames()
                });
            },

            rpc(g) {
                if (RUNTIME.hideActivity && g) return;
                try {
                    Mods.Dispatcher?.dispatch({
                        type: CONST.EVT.RPC,
                        socketId: null,
                        pid: g ? g.pid : 9999,
                        activity: g ? {
                            application_id: g.id,
                            name: g.name,
                            type: 0,
                            details: null,
                            state: null,
                            timestamps: { start: g.start },
                            icon: g.icon,
                            assets: null
                        } : null
                    });
                } catch (e) {
                    Logger.log(`[RPC Cleanup] ${e.message}`, "debug");
                }
            },

            clean() {
                this.games = [];
                this.toggle(false);
                this.syncPresenceSuppression();
                this.rpc(null);
            }
        };

        const describeHeartbeatError = payload => {
            const e = payload?.error ?? payload;
            const parts = [];
            const status = e?.status ?? e?.httpStatus;
            if (status) parts.push(`HTTP ${status}`);
            const code = e?.body?.code ?? e?.code;
            if (code != null && code !== status) parts.push(`code ${code}`);
            const message = e?.body?.message ?? e?.message;
            if (message) parts.push(String(message));
            if (!parts.length) {
                try { parts.push(JSON.stringify(e).slice(0, 160)); } catch { parts.push(String(e)); }
            }
            return parts.join(", ") || "no detail";
        };

        /* ── task handlers ──────────────────────────────────────────── */

        const Tasks = {
            skipped: new Set(),
            outcomes: new Map(),
            _streamReal: undefined,
            _streamSpoofs: 0,

            readProgress(userStatus, key) {
                const p = userStatus?.progress;
                const entry = p instanceof Map ? p.get(key) : p?.[key];
                return entry?.value ?? userStatus?.streamProgressSeconds ?? 0;
            },

            sanitize(name) { return name.replace(/[^a-zA-Z0-9 ]/g, "").trim().replace(/\s+/g, " "); },

            appIdFor(cfg, keyName, legacyAppId) {
                return taskAt(cfg?.tasks, keyName)?.applications?.[0]?.id ?? legacyAppId ?? null;
            },

            detectType(cfg, applicationId) {
                const keys = taskKeys(cfg.tasks);
                const typeMap = [
                    { match: k => k === "ACHIEVEMENT_IN_ACTIVITY", type: "ACHIEVEMENT" },
                    { match: k => k === "PLAY_ACTIVITY", type: "ACTIVITY" },
                    { match: k => k.includes("VIDEO"), type: "WATCH_VIDEO", prefer: ["WATCH_VIDEO"] },
                    { match: k => k.startsWith("PLAY"), type: "GAME", prefer: ["PLAY_ON_DESKTOP"] },
                    { match: k => k.startsWith("STREAM"), type: "STREAM", prefer: ["STREAM_ON_DESKTOP"] },
                    { match: k => k.includes("ACTIVITY"), type: "ACTIVITY" }
                ];

                for (const { match, type, prefer } of typeMap) {
                    const keyName = (prefer && keys.find(k => prefer.includes(k)))
                        || keys.find(k => match(k) && !CONSOLE_ONLY_KEYS.has(k));
                    if (keyName) {
                        return {
                            type, keyName,
                            target: taskAt(cfg.tasks, keyName)?.target ?? 0,
                            appId: this.appIdFor(cfg, keyName, applicationId)
                        };
                    }
                }

                if (keys.length > 0 && keys.every(k => CONSOLE_ONLY_KEYS.has(k))) return null;

                if (applicationId) {
                    return {
                        type: "GAME", keyName: "PLAY_ON_DESKTOP",
                        target: taskAt(cfg.tasks, keys[0])?.target ?? 0,
                        appId: applicationId
                    };
                }

                return null;
            },

            pickExecutable(executables, cleanName) {
                const loose = v => v.replace(/[^a-z0-9]/gi, "").toLowerCase();
                const fallbackExe = `${cleanName.replace(/\s+/g, "")}.exe`;

                const win32 = (Array.isArray(executables) ? executables : [])
                    .filter(x => x?.os === "win32" && typeof x.name === "string" && x.name.length > 0)
                    .map(x => x.name.replace(">", "").replace(/\\/g, "/"));
                if (win32.length === 0) return { exeName: fallbackExe, relPath: `${cleanName}/${fallbackExe}` };

                const rank = n => [
                    /(^|[-_./ ])test([-_. ]|\.exe$)/i.test(n) ? "1" : "0",
                    /launcher/i.test(n) ? "1" : "0",
                    n.includes("/") ? "1" : "0",
                    n
                ].join("");
                const chosen = win32.slice().sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0))[0];
                const parts = chosen.split("/").filter(Boolean);
                const exeName = parts[parts.length - 1];
                const dirs = parts.slice(0, -1);

                const alreadyRooted = dirs.length > 0 && loose(dirs[0]) === loose(cleanName);
                return { exeName, relPath: (alreadyRooted ? parts : [cleanName, ...parts]).join("/") };
            },

            async fetchGameData(appId, appName) {
                try {
                    const res = await Mods.API.get({ url: `/applications/public?application_ids=${appId}` });
                    const appData = res?.body?.[0];
                    const cleanName = this.sanitize(appData?.name || appName);
                    const { exeName, relPath } = this.pickExecutable(appData?.executables, cleanName);

                    return {
                        name: appData?.name || appName,
                        icon: appData?.icon,
                        exeName,
                        cmdLine: `C:\\Program Files\\${relPath.replace(/\//g, "\\")}`,
                        exePath: `c:/program files/${relPath.toLowerCase()}`,
                        id: appId
                    };
                } catch (e) {
                    Logger.log(`[FetchGame] Fallback for ${appName}: ${e?.message ?? e}`, "debug");
                    const cleanName = this.sanitize(appName);
                    const safeExe = `${cleanName.replace(/\s+/g, "")}.exe`;
                    return {
                        name: appName, exeName: safeExe,
                        cmdLine: `C:\\Program Files\\${cleanName}\\${safeExe}`,
                        exePath: `c:/program files/${cleanName.toLowerCase()}/${safeExe}`,
                        id: appId
                    };
                }
            },

            async claimReward(questId) {
                return await Mods.API.post({
                    url: `/quests/${questId}/claim-reward`,
                    body: { platform: 0, location: 11, is_targeted: false, metadata_sealed: null, traffic_metadata_sealed: sealedFor(questId) }
                });
            },

            failTask(q, t, reason) {
                const currentProgress = Logger.tasks.get(q.id)?.cur ?? 0;
                Logger.updateTask(q.id, { name: t.name, type: t.type, cur: currentProgress, max: t.target, status: "FAILED" });
                Logger.log(`[Task] Aborted "${t.name}": ${reason}`, "err");
                Tasks.skipped.add(q.id);
                recordOutcome(Tasks.outcomes, q.id, "failed");
                setTimeout(() => Logger.removeTask(q.id), 2000);
            },

            async VIDEO(q, t, s) {
                let cur = s?.progress?.[t.keyName]?.value ?? s?.progress?.[t.type]?.value ?? 0;
                let failCount = 0;

                Logger.updateTask(q.id, { name: t.name, type: "VIDEO", cur, max: t.target, status: "RUNNING" });

                const startTime = Date.now();
                let calls = 0;

                while (cur < t.target && RUNTIME.running) {
                    const delayMs = rnd(7000, 9500);
                    await sleep(delayMs);

                    const elapsedSec = (delayMs / 1000) + (Math.random() * 0.02 - 0.01);
                    cur += elapsedSec;

                    const payloadTs = Number(Math.min(t.target, cur).toFixed(6));

                    try {
                        const r = await Traffic.enqueue(`/quests/${q.id}/video-progress`, { timestamp: payloadTs });
                        calls++;
                        const serverVal = r?.body?.progress?.[t.keyName]?.value ?? r?.body?.progress?.WATCH_VIDEO?.value;
                        if (serverVal > cur) cur = Math.min(t.target, serverVal);
                        if (r?.body?.completed_at) break;
                        failCount = 0;
                    } catch (e) {
                        failCount++;
                        const err = ErrorHandler.classify(e);
                        if (err.isClientError) {
                            Logger.log(`[Task] Video quest unavailable (HTTP ${err.status}). Skipping.`, "warn");
                            return Tasks.failTask(q, t, `Client Error ${err.status}`);
                        }
                        if (failCount >= SYS.MAX_TASK_FAILURES) {
                            return Tasks.failTask(q, t, "Too many network failures");
                        }
                        Logger.log(`[Task] VIDEO progress failed (${failCount}/${SYS.MAX_TASK_FAILURES}): ${err.message}`, "debug");
                    }

                    Logger.updateTask(q.id, { name: t.name, type: "VIDEO", cur, max: t.target, status: "RUNNING" });

                    if (Date.now() - startTime > SYS.MAX_TIME) {
                        return Tasks.failTask(q, t, "Timeout exceeded");
                    }
                }
                if (RUNTIME.running) {
                    Logger.log(`[Task] VIDEO "${t.name}" done in ${calls} API calls`, "debug");
                    Tasks.finish(q, t);
                }
            },

            GAME(q, t, s) { return Tasks.generic(q, t, "GAME", "PLAY_ON_DESKTOP", s); },
            STREAM(q, t, s) { return Tasks.generic(q, t, "STREAM", "STREAM_ON_DESKTOP", s); },

            async generic(q, t, type, fallbackKey, s) {
                if (!RUNTIME.running) return;
                const key = t.keyName || fallbackKey;
                const gameData = await this.fetchGameData(t.appId, t.name);

                if (!RUNTIME.running) return;

                return new Promise(resolve => {
                    const pid = rnd(2500, 12500) * 4;
                    const game = {
                        id: gameData.id, name: gameData.name, icon: gameData.icon,
                        pid, pidPath: [pid], processName: gameData.name, start: Date.now(),
                        exeName: gameData.exeName, exePath: gameData.exePath, cmdLine: gameData.cmdLine,
                        executables: [{ os: "win32", name: gameData.exeName, is_launcher: false }],
                        windowHandle: 0, fullscreenType: 0, overlay: true, sandboxed: false,
                        hidden: false, isLauncher: false
                    };

                    let cleanupHook;
                    let cleaned = false;
                    let spoofReleased = false;
                    let watchdogTimer;
                    let beats = 0;
                    let failedBeats = 0;
                    let consecutiveFailures = 0;
                    let lastFailure = null;

                    if (type === "STREAM") {
                        if (Mods.StreamStore) {
                            if (Tasks._streamSpoofs === 0) Tasks._streamReal = Mods.StreamStore.getStreamerActiveStreamMetadata;
                            Tasks._streamSpoofs++;
                            Mods.StreamStore.getStreamerActiveStreamMetadata = () => ({ id: gameData.id, pid, sourceName: gameData.name });
                        }
                        cleanupHook = () => {
                            if (Mods.StreamStore && Tasks._streamSpoofs > 0 && --Tasks._streamSpoofs === 0) {
                                Mods.StreamStore.getStreamerActiveStreamMetadata = Tasks._streamReal;
                            }
                        };
                    } else {
                        Patcher.add(game);
                        cleanupHook = () => Patcher.remove(game);
                    }

                    const seeded = Tasks.readProgress(s, key);
                    Logger.updateTask(q.id, { name: t.name, type, cur: seeded, max: t.target, status: "RUNNING" });
                    Logger.log(`[Task] Started ${type}: ${gameData.name}`, "info");

                    const stopWatching = () => {
                        if (cleaned) return;
                        cleaned = true;
                        clearTimeout(safetyTimer);
                        clearTimeout(watchdogTimer);
                        try { Mods.Dispatcher?.unsubscribe(CONST.EVT.HEARTBEAT, check); } catch (e) {
                            Logger.log(`[Dispatcher] Unsubscribe failed: ${e.message}`, "debug");
                        }
                        try { Mods.Dispatcher?.unsubscribe(CONST.EVT.HEARTBEAT_FAIL, onFail); } catch (e) {
                            Logger.log(`[Dispatcher] Unsubscribe failed: ${e.message}`, "debug");
                        }
                    };

                    const releaseSpoof = () => {
                        if (spoofReleased) return;
                        spoofReleased = true;
                        try { cleanupHook(); } catch (e) { Logger.log(`[Task] Cleanup: ${e.message}`, "debug"); }
                        RUNTIME.cleanups.delete(abort);
                    };

                    const finish = () => { stopWatching(); releaseSpoof(); };

                    const linger = async () => {
                        const maxMinutes = Number(CONFIG.PLAY_SESSION_TAIL_MIN ?? 0);
                        if (!Number.isFinite(maxMinutes) || maxMinutes <= 0) return;
                        const maxMs = Math.round(maxMinutes * 60 * 1000);
                        const tailMs = rnd(Math.round(maxMs * 0.4), maxMs);
                        Logger.log(`[Task] Holding ${type} "${gameData.name}" for ${Math.round(tailMs / 1000)}s after completion.`, "debug");
                        const step = 500;
                        for (let waited = 0; waited < tailMs && RUNTIME.running && !spoofReleased; waited += step) {
                            await sleep(Math.min(step, tailMs - waited));
                        }
                    };

                    const abort = () => { finish(); resolve(); };

                    const safetyTimer = setTimeout(() => {
                        if (RUNTIME.running) Tasks.failTask(q, t, "Timeout exceeded (25m)");
                        finish();
                        resolve();
                    }, SYS.MAX_TIME);

                    const armWatchdog = () => {
                        clearTimeout(watchdogTimer);
                        watchdogTimer = setTimeout(() => {
                            if (cleaned || !RUNTIME.running) return;
                            const failureTail = failedBeats > 0
                                ? ` and ${failedBeats} failed beat(s), the last one ${lastFailure}`
                                : "";
                            Logger.log(beats === 0
                                ? (failedBeats > 0
                                    ? `[Task] Discord never reported progress for "${t.name}". All ${failedBeats} heartbeat(s) it tried failed, the last one ${lastFailure}.`
                                    : `[Task] Discord never reported progress for "${t.name}". It is not accepting the injected process on this client, so there is nothing to wait for.`)
                                : `[Task] Discord stopped reporting progress for "${t.name}" after ${beats} update(s)${failureTail}. Giving up instead of idling.`, "err");
                            Tasks.failTask(q, t, failedBeats > 0
                                ? `No heartbeat from Discord (${failedBeats} failed beat(s))`
                                : "No heartbeat from Discord");
                            finish();
                            resolve();
                        }, SYS.HEARTBEAT_GRACE);
                    };
                    armWatchdog();

                    const check = d => {
                        if (!RUNTIME.running) { finish(); resolve(); return; }
                        if (d?.questId !== q.id) return;

                        beats++;
                        consecutiveFailures = 0;
                        armWatchdog();
                        const prog = Tasks.readProgress(d.userStatus, key);
                        Logger.updateTask(q.id, {
                            name: t.name, type, cur: prog, max: t.target, status: "RUNNING",
                            serverCur: prog, serverAt: Date.now()
                        });

                        if (prog >= t.target) {
                            stopWatching();
                            Promise.resolve(Tasks.finish(q, t))
                                .then(linger)
                                .finally(() => { releaseSpoof(); resolve(); });
                        }
                    };

                    const onFail = d => {
                        if (!RUNTIME.running) { finish(); resolve(); return; }
                        if (d?.questId !== q.id) return;

                        failedBeats++;
                        consecutiveFailures++;
                        lastFailure = describeHeartbeatError(d);

                        if (consecutiveFailures >= SYS.MAX_TASK_FAILURES) {
                            Logger.log(`[Task] Discord's heartbeat for "${t.name}" failed ${consecutiveFailures} times in a row: ${lastFailure}. Giving up rather than waiting out the watchdog.`, "err");
                            Tasks.failTask(q, t, `Discord could not report progress (${lastFailure})`);
                            finish();
                            resolve();
                            return;
                        }

                        Logger.log(`[Task] Discord's heartbeat for "${t.name}" failed (${consecutiveFailures}/${SYS.MAX_TASK_FAILURES}): ${lastFailure}`, "debug");
                        if (beats > 0) armWatchdog();
                    };

                    Mods.Dispatcher?.subscribe(CONST.EVT.HEARTBEAT, check);
                    Mods.Dispatcher?.subscribe(CONST.EVT.HEARTBEAT_FAIL, onFail);
                    RUNTIME.cleanups.add(abort);
                });
            },

            _relayUrl: "http://127.0.0.1:43210",
            _relayProbe: null,
            _relayProbeAt: 0,
            RELAY_PROBE_TTL: 60000,

            _probeRelay() {
                if (this._relayProbe && Date.now() - this._relayProbeAt < this.RELAY_PROBE_TTL) return this._relayProbe;
                this._relayProbeAt = Date.now();
                return this._relayProbe = (async () => {
                    try {
                        const r = await Promise.race([
                            fetch(`${this._relayUrl}/health`, { method: "GET", redirect: "error" }),
                            new Promise((_, reject) => setTimeout(() => reject(new Error("probe timeout")), 800))
                        ]);
                        if (!RUNTIME.running) return false;
                        if (r.ok) Logger.log("[Bypass] Orion Relay detected on 127.0.0.1:43210.", "info");
                        return r.ok;
                    } catch (_) {
                        return false;
                    }
                })();
            },

            async _bypassPost(url, headers, jsonBody) {
                const relayAvailable = await this._probeRelay();
                if (!RUNTIME.running) throw new Error("Shutdown");
                if (relayAvailable) {
                    let r;
                    try {
                        r = await fetch(`${this._relayUrl}/proxy`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json", "X-Orion-Relay": "1" },
                            body: JSON.stringify({ url, headers, body: jsonBody }),
                            redirect: "error"
                        });
                        if (!RUNTIME.running) throw new Error("Shutdown");
                    } catch (e) {
                        if (!RUNTIME.running) throw e;
                        this._relayProbe = null;
                        Logger.log(`[Bypass] Relay stopped responding, trying other transports: ${e?.message ?? e}`, "debug");
                    }
                    if (r) {
                        if (!r.ok) {
                            const body = await r.text();
                            if (!RUNTIME.running) throw new Error("Shutdown");
                            if (r.status === 403 && body.includes("X-Orion-Relay")) {
                                this._relayProbe = null;
                                Logger.log("[Bypass] The running Orion Relay is out of date. Trying other transports.", "warn");
                                r = null;
                            } else {
                                throw { status: r.status, body };
                            }
                        }
                    }
                    if (r) {
                        const result = await r.json();
                        if (!RUNTIME.running) throw new Error("Shutdown");
                        if (!result.ok) throw { status: result.status, body: result.body };
                        return result;
                    }
                }

                try {
                    const helper = window.VencordNative?.pluginHelpers?.OrionQuests;
                    if (helper) {
                        const u = new URL(url);
                        const appId = u.hostname.split(".")[0];
                        const questId = headers["X-Discord-Quest-ID"];
                        const referrer = headers.Referer;
                        if (u.pathname.endsWith("/acf/authorize")) {
                            const { code } = JSON.parse(jsonBody);
                            const r = await helper.discordsaysAuthorize({ appId, questId, authCode: code, referrer });
                            if (!RUNTIME.running) throw new Error("Shutdown");
                            if (!r.ok) throw { status: r.status, body: r.body };
                            return { ok: true, status: r.status, body: r.body };
                        }
                        if (u.pathname.endsWith("/acf/quest/progress")) {
                            const { progress } = JSON.parse(jsonBody);
                            const token = headers["X-Auth-Token"];
                            const r = await helper.discordsaysProgress({ appId, questId, token, target: progress, referrer });
                            if (!RUNTIME.running) throw new Error("Shutdown");
                            if (!r.ok) throw { status: r.status, body: r.body };
                            return { ok: true, status: r.status, body: r.body };
                        }
                    }
                } catch (e) {
                    if (!RUNTIME.running) throw e;
                    if (e?.status) throw e;
                    Logger.log(`[Bypass] VencordNative path errored: ${e?.message ?? e}`, "debug");
                }

                const dn = window.DiscordNative;
                if (dn) {
                    const probes = [
                        () => dn.http?.makeRequest,
                        () => dn.app?.makeRequest,
                    ];
                    for (const probe of probes) {
                        if (!RUNTIME.running) throw new Error("Shutdown");
                        try {
                            const fn = probe();
                            if (typeof fn === "function") {
                                const r = await fn.call(dn, { method: "POST", url, headers, body: jsonBody });
                                if (!RUNTIME.running) throw new Error("Shutdown");
                                if (r && (r.status || r.statusCode)) {
                                    const status = r.status ?? r.statusCode;
                                    return { ok: status >= 200 && status < 300, status, body: r.body ?? r.responseText ?? "" };
                                }
                            }
                        } catch (e) {
                            if (!RUNTIME.running) throw e;
                        }
                    }
                }

                if (!RUNTIME.running) throw new Error("Shutdown");
                const res = await fetch(url, { method: "POST", headers, body: jsonBody, redirect: "error" });
                if (!RUNTIME.running) throw new Error("Shutdown");
                const body = await res.text();
                if (!RUNTIME.running) throw new Error("Shutdown");
                if (!res.ok) throw { status: res.status, body };
                return { ok: true, status: res.status, body };
            },

            async bypassAchievement(q, t) {
                const appId = t.appId || q.config?.application?.id;
                let reason = null;
                if (!appId) {
                    reason = "this quest carries no application id, so there is nothing to authorize against";
                    return { ok: false, reason };
                }
                if (!/^\d+$/.test(String(appId))) {
                    reason = `the quest's application id ("${appId}") is not numeric, so it was refused before any request went out`;
                    Logger.log(`[Bypass] Refusing non-numeric appId "${appId}".`, "warn");
                    return { ok: false, reason };
                }

                let preGrantIds;
                try {
                    const before = await Mods.API.get({ url: "/oauth2/tokens" });
                    if (!RUNTIME.running) return { ok: false, reason };
                    preGrantIds = new Set((before?.body || []).filter(tk => tk.application?.id === appId).map(tk => tk.id));
                } catch (e) {
                    if (!RUNTIME.running) return { ok: false, reason };
                    Logger.log(`[Bypass] Couldn't snapshot existing grants: ${e?.message}`, "warn");
                    return { ok: false, reason };
                }

                try {
                    let appName = null;
                    try {
                        const a = await Mods.API.get({ url: `/applications/public?application_ids=${appId}` });
                        if (!RUNTIME.running) return { ok: false, reason };
                        appName = a?.body?.[0]?.name ?? null;
                    } catch (_) {
                        if (!RUNTIME.running) return { ok: false, reason };
                    }
                    const consented = await Consent.ask(appId, appName);
                    if (!RUNTIME.running) return { ok: false, reason };
                    if (!consented) {
                        Logger.log(`[Bypass] Consent declined for "${t.name}". Not authorizing the app.`, "warn");
                        return { ok: false, reason };
                    }

                    Logger.log(`[Bypass] Trying Discord Says auth flow for "${t.name}"...`, "info");

                    const authRes = await Mods.API.post({
                        url: "/oauth2/authorize",
                        query: {
                            response_type: "code",
                            client_id: appId,
                            scope: "identify applications.commands applications.entitlements"
                        },
                        body: {
                            permissions: "0",
                            authorize: true,
                            integration_type: 1,
                            location_context: { guild_id: "10000", channel_id: "10000", channel_type: 10000 }
                        }
                    });
                    if (!RUNTIME.running) return { ok: false, reason };
                    const location = authRes?.body?.location;
                    if (!location) throw new Error("no location in /oauth2/authorize response");
                    const authCode = new URL(location).searchParams.get("code");
                    if (!authCode) throw new Error("no code in authorize location");

                    const ticketRes = await Mods.API.post({ url: `/applications/${appId}/proxy-tickets`, body: {} });
                    if (!RUNTIME.running) return { ok: false, reason };
                    const proxyTicket = ticketRes?.body?.ticket;
                    if (!proxyTicket) throw new Error("no proxy ticket");

                    const referrer = `https://${appId}.discordsays.com/?instance_id=example-cl-instance&platform=desktop&discord_proxy_ticket=${encodeURIComponent(proxyTicket)}`;

                    const dsAuthRes = await Tasks._bypassPost(
                        `https://${appId}.discordsays.com/.proxy/acf/authorize`,
                        { "Content-Type": "application/json", "X-Auth-Token": "", "X-Discord-Quest-ID": q.id, "Referer": referrer },
                        JSON.stringify({ code: authCode })
                    );
                    if (!RUNTIME.running) return { ok: false, reason };
                    let dsToken;
                    try { dsToken = JSON.parse(dsAuthRes.body)?.token; }
                    catch { throw new Error("discordsays returned non-JSON: " + String(dsAuthRes.body).slice(0, 120)); }
                    if (!dsToken) throw new Error("no discordsays token");

                    await Tasks._bypassPost(
                        `https://${appId}.discordsays.com/.proxy/acf/quest/progress`,
                        { "Content-Type": "application/json", "X-Auth-Token": dsToken, "X-Discord-Quest-ID": q.id, "Referer": referrer },
                        JSON.stringify({ progress: t.target })
                    );
                    if (!RUNTIME.running) return { ok: false, reason };

                    Logger.log(`[Bypass] Success. "${t.name}" completed via Discord Says.`, "success");
                    return { ok: true, reason: null };
                } catch (e) {
                    if (!RUNTIME.running) return { ok: false, reason };
                    if (e instanceof TypeError && /failed to fetch|networkerror/i.test(e.message)) {
                        Logger.log(`[Bypass] Discord's CSP blocks reaching discordsays.com. Skipping "${t.name}".`, "warn");
                        return { ok: false, reason };
                    }
                    const code = e?.body?.code;
                    if (code === 50165) {
                        reason = "the activity is age-gated or delisted";
                        Logger.log(`[Bypass] "${t.name}" can't be launched (age-gated or delisted).`, "warn");
                        return { ok: false, reason };
                    }
                    const parts = [];
                    if (e?.status) parts.push(`HTTP ${e.status}`);
                    if (code) parts.push(`code ${code}`);
                    if (e?.body?.message) parts.push(e.body.message);
                    else if (e?.message) parts.push(e.message);
                    else if (typeof e === "string") parts.push(e);
                    else if (e) { try { parts.push(JSON.stringify(e).slice(0, 200)); } catch { parts.push(String(e)); } }
                    reason = `the Discord Says bypass failed (${parts.join(", ") || "unknown error"})`;
                    Logger.log(`[Bypass] Failed: ${parts.join(", ") || "unknown"}`, "warn");
                    return { ok: false, reason };
                } finally {
                    if (preGrantIds) {
                        try {
                            const after = await Mods.API.get({ url: "/oauth2/tokens" });
                            const ours = (after?.body || []).filter(tk => tk.application?.id === appId && !preGrantIds.has(tk.id));
                            for (const g of ours) await Mods.API.del({ url: `/oauth2/tokens/${g.id}` });
                        } catch (e) {
                            Logger.log(`[Bypass] Deauthorize cleanup non-fatal: ${e?.message}`, "debug");
                        }
                    }
                }
            },

            async ACHIEVEMENT(q, t) {
                Logger.updateTask(q.id, { name: t.name, type: "ACHIEVEMENT", cur: 0, max: t.target, status: "RUNNING" });

                const key = buildStreamKey();

                if (key) {
                    Logger.log(`[Task] Attempting heartbeat spoofing for "${t.name}"...`, "info");
                    const beat = { stream_key: key, application_id: String(t.appId || ""), terminal: false };
                    let cur = 0;
                    let failCount = 0;

                    while (cur < t.target && RUNTIME.running) {
                        try {
                            const r = await Traffic.enqueue(`/quests/${q.id}/heartbeat`, beat);
                            if (!RUNTIME.running) return;
                            cur = r?.body?.progress?.[t.keyName]?.value ?? r?.body?.progress?.ACHIEVEMENT_IN_ACTIVITY?.value ?? cur;
                            Logger.updateTask(q.id, { name: t.name, type: "ACHIEVEMENT", cur, max: t.target, status: "RUNNING" });
                            failCount = 0;

                            if (cur >= t.target) {
                                try { await Traffic.enqueue(`/quests/${q.id}/heartbeat`, { ...beat, terminal: true }); }
                                catch (_) { }
                                break;
                            }
                        } catch (e) {
                            if (!RUNTIME.running) return;
                            failCount++;
                            const err = ErrorHandler.classify(e);
                            if (err.isClientError || failCount >= SYS.MAX_TASK_FAILURES) {
                                break;
                            }
                        }
                        await sleep(rnd(19000, 22000));
                    }

                    if (cur >= t.target && RUNTIME.running) return Tasks.finish(q, t);
                }

                if (!RUNTIME.running) return;
                const bypass = await Tasks.bypassAchievement(q, t);
                if (!RUNTIME.running) return;
                if (bypass.ok) return Tasks.finish(q, t);

                Logger.log(`[Task] Skipping "${t.name}". No auto-completion path worked.`, "warn");
                return Tasks.failTask(q, t, bypass.reason ?? "no auto-completion path worked");
            },

            async ACTIVITY(q, t) {
                const key = buildStreamKey();
                if (!key) {
                    return Tasks.failTask(q, t, "No voice channel found");
                }

                const beat = { stream_key: key, application_id: String(t.appId || ""), terminal: false };
                let cur = 0;
                let failCount = 0;
                let stalledBeats = 0;
                Logger.updateTask(q.id, { name: t.name, type: "ACTIVITY", cur, max: t.target, status: "RUNNING" });

                const startTime = Date.now();

                while (cur < t.target && RUNTIME.running) {
                    try {
                        const r = await Traffic.enqueue(`/quests/${q.id}/heartbeat`, beat);
                        const reported = r?.body?.progress?.[t.keyName]?.value ?? r?.body?.progress?.PLAY_ACTIVITY?.value;
                        if (typeof reported === "number") { cur = reported; stalledBeats = 0; }
                        else if (++stalledBeats >= SYS.MAX_TASK_FAILURES) return Tasks.failTask(q, t, "Discord credited no progress");
                        Logger.updateTask(q.id, { name: t.name, type: "ACTIVITY", cur, max: t.target, status: "RUNNING" });
                        failCount = 0;
                        if (cur >= t.target) {
                            try { await Traffic.enqueue(`/quests/${q.id}/heartbeat`, { ...beat, terminal: true }); }
                            catch (e) { Logger.log(`[ACTIVITY] Final heartbeat failed: ${e?.message}`, "debug"); }
                            break;
                        }
                    } catch (e) {
                        failCount++;
                        const err = ErrorHandler.classify(e);
                        if (err.isClientError) {
                            Logger.log(`[Task] Activity quest unavailable (HTTP ${err.status}). Skipping.`, "warn");
                            return Tasks.failTask(q, t, `Client Error ${err.status}`);
                        }
                        if (failCount >= SYS.MAX_TASK_FAILURES) {
                            return Tasks.failTask(q, t, "Too many network failures");
                        }
                        Logger.log(`[Task] ACTIVITY heartbeat failed (${failCount}/${SYS.MAX_TASK_FAILURES}): ${err.message}`, "debug");
                    }

                    if (Date.now() - startTime > SYS.MAX_TIME) {
                        return Tasks.failTask(q, t, "Timeout exceeded");
                    }
                    await sleep(rnd(19000, 22000));
                }
                if (RUNTIME.running && cur >= t.target) Tasks.finish(q, t);
            },

            async finish(q, t) {
                Logger.updateTask(q.id, { name: t.name, type: t.type, cur: t.target, max: t.target, status: "COMPLETED" });
                recordOutcome(Tasks.outcomes, q.id, "completed");
                Logger.log(`[Task] Completed "${t.name}"!`, "success");
                Sound.play("tick");

                try {
                    if (typeof Notification !== "undefined") {
                        if (Notification.permission === "default") { try { await Notification.requestPermission(); } catch (_) { } }
                        if (Notification.permission === "granted") {
                            new Notification("ZenCord Questify · Quest abgeschlossen", { body: t.name, icon: ZENCORD_LOGO, tag: `questify-${q.id}` });
                        }
                    }
                } catch (e) { Logger.log(`[Notification] ${e.message}`, "debug"); }

                if (RUNTIME.autoClaim) {
                    try {
                        await sleep(rnd(2500, 6000));
                        if (!RUNTIME.running) return;
                        const claimRes = await this.claimReward(q.id);

                        if (claimRes?.body?.claimed_at) {
                            Logger.log(`[Claim] Reward for "${t.name}" claimed automatically!`, "success");
                            Logger.updateTask(q.id, { name: t.name, type: t.type, cur: t.target, max: t.target, status: "CLAIMED" });
                            setTimeout(() => Logger.removeTask(q.id), 2000);
                            return;
                        }
                    } catch (e) {
                        const needsCaptcha = e?.body?.captcha_key || e?.body?.captcha_sitekey;
                        if (needsCaptcha) {
                            Logger.log(`[Claim] Captcha required for "${t.name}". Use UI button.`, "warn");
                        } else {
                            Logger.log(`[Claim] Auto-claim failed for "${t.name}": ${e?.body?.message ?? e?.message}`, "err");
                        }
                    }
                }

                Logger.updateTask(q.id, { name: t.name, type: t.type, cur: t.target, max: t.target, status: "COMPLETED", claimable: true, questId: q.id });
            }
        };

        /* ── webpack module extraction ─────────────────────────────── */

        function findShowCurrentGameSetting(moduleCache) {
            if (!moduleCache) return undefined;

            let actions, delay, BoolValue;
            for (const m of Object.values(moduleCache)) {
                try {
                    const exp = m?.exports;
                    if (!exp || typeof exp !== "object") continue;

                    for (const key of Object.keys(exp)) {
                        const p = exp[key];
                        if (!p) continue;

                        if (!BoolValue && typeof p.create === "function"
                            && String(p.typeName ?? "").includes("Bool")) BoolValue = p;

                        if (!actions && typeof p.updateAsync === "function"
                            && (p.ProtoClass?.typeName?.endsWith(".PreloadedUserSettings") || p.type === 1)) {
                            actions = p;
                            delay = exp.UserSettingsDelay?.INFREQUENT_USER_ACTION ?? 0;
                        }
                    }
                    if (actions && BoolValue) break;
                } catch { }
            }
            if (!actions) return undefined;

            return {
                getSetting: () => actions.getCurrentValue?.()?.status?.showCurrentGame?.value,
                updateSetting: value => actions.updateAsync("status", settings => {
                    if (settings.showCurrentGame && typeof settings.showCurrentGame.value === "boolean") {
                        settings.showCurrentGame.value = value;
                    } else if (BoolValue) {
                        settings.showCurrentGame = BoolValue.create({ value });
                    } else {
                        throw new Error("BoolValue proto type not found");
                    }
                }, delay)
            };
        }

        function loadModules() {
            try {
                if (typeof window.Vencord !== "undefined" && window.Vencord.Webpack) {
                    Logger.log("[System] Vencord/ZenCord detected. Using Webpack API...", "info");
                    const W = window.Vencord.Webpack;

                    let routerModule;
                    try {
                        const m = W.findByCode("transitionTo -");
                        if (m) {
                            for (const prop of [m, m.default, ...Object.values(m)]) {
                                if (typeof prop === "function" && prop.toString().includes("transitionTo -")) {
                                    routerModule = { transitionTo: prop };
                                    break;
                                }
                            }
                        }
                    } catch (e) { }

                    const apiCandidate = (W.Common?.RestAPI && typeof W.Common.RestAPI.post === "function" && typeof W.Common.RestAPI.del === "function" ? W.Common.RestAPI : null)
                        || W.findByProps("get", "post", "del", "put")
                        || W.find(m => m && typeof m.get === "function" && typeof m.post === "function" && typeof m.del === "function")
                        || W.Common?.RestAPI;
                    if (apiCandidate && !apiCandidate.del && typeof apiCandidate.delete === "function") {
                        apiCandidate.del = apiCandidate.delete;
                    }

                    let fetchQuestsFn;
                    try {
                        const fm = W.findByCode("QUESTS_FETCH_CURRENT_QUESTS_BEGIN");
                        if (typeof fm === "function") fetchQuestsFn = fm;
                        else if (fm && typeof fm === "object") {
                            fetchQuestsFn = Object.values(fm).find(v => typeof v === "function" && v.toString().includes("QUESTS_FETCH_CURRENT_QUESTS_BEGIN"));
                        }
                    } catch (_) { }

                    Mods = {
                        QuestStore: W.Common?.QuestStore || W.findStore("QuestStore") || W.findStore("QuestsStore"),
                        RunStore: W.Common?.RunningGameStore || W.findStore("RunningGameStore"),
                        StreamStore: W.Common?.ApplicationStreamingStore || W.findStore("ApplicationStreamingStore"),
                        ChanStore: W.Common?.ChannelStore || W.findStore("ChannelStore"),
                        GuildChanStore: W.Common?.GuildChannelStore || W.findStore("GuildChannelStore"),
                        UserStore: W.Common?.UserStore || W.findStore("UserStore"),
                        OrbStore: W.findStore("VirtualCurrencyStore"),
                        Premium: W.findByProps("canUseMoreQuestOrbs", "canUseShopDiscounts"),
                        Dispatcher: W.Common?.FluxDispatcher || W.findByProps("dispatch", "subscribe", "flushWaitQueue"),
                        API: apiCandidate,
                        Router: routerModule,
                        FetchQuests: fetchQuestsFn,
                        ShowCurrentGame: findShowCurrentGameSetting(W.cache || W.wreq?.c)
                    };

                    const required = ["QuestStore", "API", "Dispatcher", "RunStore"];
                    const missing = required.filter(k => !Mods[k]);

                    if (missing.length === 0) {
                        const optional = ["StreamStore", "ChanStore", "GuildChanStore", "Router"];
                        optional.forEach(k => { if (!Mods[k]) Logger.log(`[System] Optional module '${k}' not found.`, "warn"); });

                        Patcher.init(Mods.RunStore);
                        return true;
                    }
                }

                if (typeof webpackChunkdiscord_app !== "undefined") {
                    let req;
                    webpackChunkdiscord_app.push([[Symbol()], {}, r => {
                        const cur = Object.keys(req?.c || {}).length;
                        const incoming = Object.keys(r?.c || {}).length;
                        if (incoming > cur) req = r;
                    }]);
                    webpackChunkdiscord_app.pop();

                    if (req?.c) {
                        const modules = Object.values(req.c);

                        function findStore(storeName) {
                            for (const m of modules) {
                                try {
                                    const exp = m?.exports;
                                    if (!exp || typeof exp !== "object") continue;
                                    for (const key of Object.keys(exp)) {
                                        const prop = exp[key];
                                        if (prop && typeof prop === "object"
                                            && prop.__proto__?.constructor?.displayName === storeName) {
                                            return prop;
                                        }
                                    }
                                } catch { }
                            }
                            return undefined;
                        }

                        function findDispatcher() {
                            for (const m of modules) {
                                try {
                                    const exp = m?.exports;
                                    if (!exp || typeof exp !== "object") continue;
                                    for (const key of Object.keys(exp)) {
                                        const prop = exp[key];
                                        if (prop && prop._subscriptions
                                            && typeof prop.subscribe === "function"
                                            && typeof prop.dispatch === "function") {
                                            return prop;
                                        }
                                    }
                                } catch { }
                            }
                            return undefined;
                        }

                        function findAPI() {
                            for (const m of modules) {
                                try {
                                    const exp = m?.exports;
                                    if (!exp || typeof exp !== "object") continue;
                                    for (const key of Object.keys(exp)) {
                                        const prop = exp[key];
                                        if (prop && typeof prop.get === "function"
                                            && typeof prop.post === "function"
                                            && typeof prop.del === "function") {
                                            return prop;
                                        }
                                    }
                                } catch { }
                            }
                            return undefined;
                        }

                        Mods = {
                            QuestStore: findStore("QuestStore"),
                            RunStore: findStore("RunningGameStore"),
                            StreamStore: findStore("ApplicationStreamingStore"),
                            ChanStore: findStore("ChannelStore"),
                            GuildChanStore: findStore("GuildChannelStore"),
                            UserStore: findStore("UserStore"),
                            OrbStore: findStore("VirtualCurrencyStore"),
                            Dispatcher: findDispatcher(),
                            API: findAPI(),
                            ShowCurrentGame: findShowCurrentGameSetting(req.c)
                        };

                        Patcher.init(Mods.RunStore);
                        return true;
                    }
                }

                throw new Error("Discord Webpack modules could not be extracted.");
            } catch (e) {
                Logger.log(`[System] Module loading error: ${e.message ?? e}`, "err");
                console.error(e);
                return false;
            }
        }

        /* ── main loop ─────────────────────────────────────────────── */

        async function runConcurrent(tasks, limit) {
            const executing = new Set();

            for (const task of tasks) {
                if (!RUNTIME.running) break;

                const p = task().finally(() => executing.delete(p));
                executing.add(p);

                await sleep(rnd(1500, 4000));

                if (executing.size >= limit) {
                    await Promise.race(executing);
                }
            }

            return Promise.allSettled(executing);
        }

        async function main() {
            Logger.init();

            const getQuests = () => {
                const q = Mods.QuestStore?.quests;
                return q instanceof Map ? [...q.values()] : Object.values(q ?? {});
            };

            const refreshFromDiscord = async () => {
                try {
                    if (typeof Mods.FetchQuests === "function") {
                        Logger.log("[System] Frage aktuelle Quests von Discord ab...", "info");
                        await Mods.FetchQuests();
                        await sleep(600);
                    }
                } catch (e) {
                    Logger.log(`[System] Quest-Abruf fehlgeschlagen: ${e?.message ?? e}`, "debug");
                }
            };

            if (!loadModules()) {
                Logger.log("[System] Discord-Module konnten nicht geladen werden.", "err");
                await Logger.showStatusState({
                    tone: "err",
                    title: "Module nicht gefunden",
                    message: "Discord Webpack-Module konnten nicht geladen werden. Bitte Discord mit Strg+R neu laden.",
                    showBack: false,
                    showReload: false
                });
                return Logger.shutdown();
            }

            if (!getQuests().length) {
                await refreshFromDiscord();
                if (!getQuests().length) {
                    Logger.log("[System] Warte auf Discords Quest-Liste...", "info");
                    for (let waited = 0; waited < 10000 && !getQuests().length && RUNTIME.running && !RUNTIME.userStopped; waited += 250) {
                        await new Promise(r => setTimeout(r, 250));
                    }
                }
            }

            while (!RUNTIME.userStopped) {
                RUNTIME.running = true;
                Logger.tasks.clear();
                Tasks.outcomes.clear();
                Logger.startTicker();

                let pickerResult = null;
                while (RUNTIME.running && !RUNTIME.userStopped) {
                    const allQuests = getQuests();
                    const quests = allQuests.filter(q =>
                        !q.userStatus?.completedAt
                        && notExpired(q)
                        && q.id !== CONST.ID
                        && !Tasks.skipped.has(q.id)
                    );

                    if (!quests.length) {
                        const action = await Logger.showEmptyState(allQuests.length > 0, refreshFromDiscord);
                        if (RUNTIME.userStopped || action !== "reload") return Logger.shutdown();
                        Tasks.skipped.clear();
                        await refreshFromDiscord();
                        continue;
                    }

                    pickerResult = await Logger.showQuestPicker(quests);
                    if (RUNTIME.userStopped) return;

                    if (pickerResult?.refresh) {
                        Tasks.skipped.clear();
                        await refreshFromDiscord();
                        continue;
                    }
                    break;
                }

                if (RUNTIME.userStopped || !pickerResult) return;

                if (pickerResult.emptyUnsupported) {
                    const nextAction = await Logger.showStatusState({
                        tone: "warn",
                        title: "Keine kompatiblen Quests",
                        message: "Die offenen Quests auf diesem Account werden auf diesem Client aktuell nicht unterstützt.",
                        showBack: false,
                        showReload: true,
                        onReload: refreshFromDiscord
                    });
                    if (RUNTIME.userStopped || nextAction === "close") return Logger.shutdown();
                    Tasks.skipped.clear();
                    continue;
                }

                RUNTIME.autoEnroll = pickerResult.autoEnroll;
                RUNTIME.autoClaim = pickerResult.autoClaim;
                RUNTIME.hideActivity = pickerResult.hideActivity ?? RUNTIME.hideActivity;
                RUNTIME.playSound = pickerResult.playSound;
                RUNTIME.randomDelay = pickerResult.randomDelay;
                savePrefs({
                    autoEnroll: RUNTIME.autoEnroll,
                    autoClaim: RUNTIME.autoClaim,
                    hideActivity: RUNTIME.hideActivity,
                    playSound: RUNTIME.playSound,
                    randomDelay: RUNTIME.randomDelay
                });

                if (pickerResult.selectedQuests.size === 0) {
                    const nextAction = await Logger.showStatusState({
                        tone: "info",
                        title: "Keine Quests ausgewählt",
                        message: "Wähle mindestens eine Quest aus, um Questify zu starten.",
                        showBack: true
                    });
                    if (RUNTIME.userStopped || nextAction === "close") return Logger.shutdown();
                    continue;
                }

                let loopCount = 1;
                let endState = null;

                while (RUNTIME.running && !RUNTIME.userStopped) {
                    try {
                        Logger.log(`[Cycle] Starte Durchlauf #${loopCount}...`, "info");

                        const suspendedUntil = questAccessSuspendedUntil();
                        if (suspendedUntil) {
                            const when = suspendedUntil.getTime() === 0 ? "vorerst" : `bis ${suspendedUntil.toLocaleString()}`;
                            const msg = `Discord hat den Quest-Zugriff auf diesem Account ${when} eingeschränkt.`;
                            Logger.log(`[System] ${msg}`, "err");
                            endState = { tone: "err", title: "Quest-Zugriff eingeschränkt", message: msg };
                            break;
                        }

                        const rawQuests = getQuests();
                        let active = rawQuests.filter(q =>
                            pickerResult.selectedQuests.has(q.id)
                            && !q.userStatus?.completedAt
                            && notExpired(q)
                            && q.id !== CONST.ID
                            && !Tasks.skipped.has(q.id)
                        );

                        const blockedUntil = enrollmentBlockedUntil();
                        if (blockedUntil && active.length > 0) {
                            const enrolledActive = active.filter(q => Boolean(q.userStatus?.enrolledAt));
                            const unenrolledActive = active.filter(q => !q.userStatus?.enrolledAt);

                            if (!enrolledActive.length) {
                                const msg = `Discord blockiert neue Quest-Anmeldungen auf diesem Account bis ${blockedUntil.toLocaleString()}. Bereits angenommene Quests ("Aktiv") sind aktuell keine ausgewählt.`;
                                Logger.log(`[System] ${msg}`, "err");
                                endState = { tone: "err", title: "Anmeldung temporär blockiert", message: msg };
                                break;
                            }

                            if (unenrolledActive.length > 0) {
                                Logger.log(`[Quest] Neue Anmeldungen bis ${blockedUntil.toLocaleString()} blockiert – überspringe ${unenrolledActive.length} noch nicht angenommene Quest(s).`, "warn");
                                unenrolledActive.forEach(q => Tasks.skipped.add(q.id));
                                active = enrolledActive;
                            }
                        }

                        if (!active.length) {
                            const summary = summarizeRun(Tasks.outcomes);
                            Logger.log(`[System] ${summary.line}`, summary.blocked || summary.failed ? "warn" : "success");
                            if (summary.playDone) Sound.play("done");
                            endState = {
                                tone: summary.blocked || summary.failed ? "warn" : "success",
                                title: "Durchlauf abgeschlossen",
                                message: summary.line
                            };
                            break;
                        }

                        const queues = { video: [], game: [] };
                        const scheduledInfo = [];

                        active.forEach(q => {
                            try {
                                const cfg = selectTaskConfig(q.config);
                                const questName = q.config?.messages?.questName ?? q.id;
                                const hasTaskConfig = !!cfg?.tasks && typeof cfg.tasks === "object";
                                const typeData = hasTaskConfig ? Tasks.detectType(cfg, q.config?.application?.id) : null;
                                const blocker = questBlocker({
                                    name: questName,
                                    hasTaskConfig,
                                    keys: hasTaskConfig ? taskKeys(cfg.tasks) : [],
                                    typeData,
                                    isDesktop: SYS.IS_DESKTOP
                                });
                                if (blocker) {
                                    Logger.log(`[Quest] ${blocker} Skipping it for the rest of this run.`, "warn");
                                    Tasks.skipped.add(q.id);
                                    recordOutcome(Tasks.outcomes, q.id, "blocked");
                                    return;
                                }

                                const { type, keyName, target, appId } = typeData;

                                const tInfo = {
                                    id: q.id,
                                    appId: appId ?? 0,
                                    name: q.config?.messages?.questName ?? "Unknown Quest",
                                    target,
                                    type,
                                    keyName
                                };

                                if (!q.userStatus?.enrolledAt && !RUNTIME.autoEnroll) {
                                    Logger.updateTask(tInfo.id, {
                                        name: tInfo.name, type: tInfo.type, cur: 0, max: tInfo.target,
                                        status: "PENDING", actionRequired: "ENROLL"
                                    });
                                    return;
                                }

                                if (Logger.tasks.has(q.id) && Logger.tasks.get(q.id).status === "RUNNING") return;

                                Logger.updateTask(tInfo.id, {
                                    name: tInfo.name, type: tInfo.type, cur: 0, max: tInfo.target,
                                    status: "QUEUE", actionRequired: null
                                });

                                const taskFunc = async () => {
                                    if (!q.userStatus?.enrolledAt) {
                                        Logger.log(`[Enroll] Accepting quest: ${tInfo.name}`, "info");
                                        try {
                                            await Traffic.enqueue(`/quests/${q.id}/enroll`, {
                                                location: 11,
                                                is_targeted: false,
                                                metadata_sealed: null,
                                                traffic_metadata_sealed: sealedFor(q.id)
                                            });
                                            await sleep(rnd(800, 1500));
                                        } catch (e) {
                                            const err = ErrorHandler.classify(e);
                                            if (ErrorHandler.isSkippableQuest(e)) {
                                                Tasks.skipped.add(q.id);
                                                Logger.log(`[Enroll] ${tInfo.name} unavailable (${err.status}). Skipping.`, "warn");
                                            } else {
                                                Logger.log(`[Enroll] Failed for ${tInfo.name}: ${err.message}`, "err");
                                            }
                                            return Tasks.failTask(q, tInfo, "Enrollment failed");
                                        }
                                    }

                                    if (type === "WATCH_VIDEO") return Tasks.VIDEO(q, tInfo, q.userStatus);
                                    if (type === "ACHIEVEMENT") return Tasks.ACHIEVEMENT(q, tInfo);
                                    const runner = type === "STREAM" ? Tasks.STREAM : (type === "ACTIVITY" ? Tasks.ACTIVITY : Tasks.GAME);
                                    return runner(q, tInfo, q.userStatus);
                                };

                                if (type === "WATCH_VIDEO") queues.video.push(taskFunc);
                                else queues.game.push(taskFunc);
                                scheduledInfo.push({ appId: tInfo.appId, name: tInfo.name, type });
                            } catch (e) {
                                Logger.log(`[Quest] Error processing ${q.id}: ${e.message}`, "err");
                            }
                        });

                        const totalTasks = queues.video.length + queues.game.length;

                        if (totalTasks > 0) {
                            Logger.log(`[Cycle] Verarbeite: ${queues.video.length} Video(s), ${queues.game.length} Spiel(e).`, "info");
                            const sharedGames = new Map();
                            for (const s of scheduledInfo) {
                                if (s.type !== "GAME") continue;
                                const key = String(s.appId ?? "");
                                if (!key || key === "0") continue;
                                const g = sharedGames.get(key);
                                if (g) g.count++; else sharedGames.set(key, { name: s.name, count: 1 });
                            }
                            for (const { name, count } of sharedGames.values()) {
                                if (count < 2) continue;
                                Logger.log(`[Cycle] ${count} "${name}" Quests teilen sich dasselbe Spiel und laufen zusammen.`, "info");
                            }
                            const pGames = runConcurrent(queues.game, 1);
                            const pVideos = runConcurrent(queues.video, 2);
                            await Promise.all([pGames, pVideos]);
                        } else {
                            if (active.length === 0) {
                                Logger.log("[System] Alle ausgewählten Quests abgeschlossen!", "success");
                                endState = { tone: "success", title: "Quests abgeschlossen!", message: "Alle ausgewählten Quests wurden erledigt." };
                                break;
                            }
                            await sleep(rnd(4000, 6000));
                        }

                        if (!RUNTIME.running || RUNTIME.userStopped) break;

                        if (RUNTIME.randomDelay) {
                            const delayMs = rnd(60000, 1800000);
                            Logger.log(`[Cycle] Durchlauf #${loopCount} fertig. Zufällige Pause: ${Math.round(delayMs / 60000)} Min.`, "info");
                            await sleep(delayMs);
                        } else {
                            Logger.log(`[Cycle] Durchlauf #${loopCount} fertig. Warte kurz auf Aktualisierung...`, "info");
                            await sleep(rnd(2500, 4500));
                        }
                        loopCount++;

                    } catch (cycleError) {
                        Logger.log(`[Cycle] Fehler in Durchlauf #${loopCount}: ${cycleError?.message ?? cycleError}`, "err");
                        console.error(cycleError);
                        await sleep(3000);
                        loopCount++;
                    }
                }

                if (RUNTIME.userStopped) return;

                const hasUnclaimed = [...Logger.tasks.values()].some(t => t.claimable && !t.removing);
                if (hasUnclaimed) {
                    Logger.cleanupHooks();
                    Logger.setStopLabel("SCHLIEßEN");
                    Logger.log("[System] Quests fertig! Belohnungen oben abholen und danach auf SCHLIEßEN klicken.", "info");
                    return;
                }

                Logger.cleanupHooks();
                const nextAction = await Logger.showStatusState({
                    ...(endState ?? { tone: "success", title: "Durchlauf beendet", message: "Alle ausgewählten Aufgaben wurden verarbeitet." }),
                    showBack: true,
                    onReload: refreshFromDiscord
                });
                if (RUNTIME.userStopped || nextAction === "close") return Logger.shutdown();
                if (nextAction === "reload") Tasks.skipped.clear();
            }
        }

        main().catch(async e => {
            const msg = e?.message ?? e?.toString?.() ?? "Unbekannter Fehler";
            console.error("[Questify Fatal]", e);
            try {
                Logger.log(`[System] FEHLER: ${msg}`, "err");
                Logger.cleanupHooks();
                if (document.getElementById("questify-body") || document.getElementById("qualquester-body")) {
                    const action = await Logger.showStatusState({
                        tone: "err",
                        title: "Fehler in Questify",
                        message: msg,
                        showBack: false,
                        showReload: false
                    });
                    if (action) return Logger.shutdown();
                }
            } catch (_) { }
            Logger.shutdown();
        });
    })();
}

export const launchOrionQuests = launchQualquester;
