/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { Message } from "@vencord/discord-types";
import {
    ChannelStore,
    Menu,
    MessageStore,
    SelectedChannelStore,
    showToast,
    Tooltip,
    useEffect,
    UserStore,
    useState,
    VoiceStateStore,
    WindowStore
} from "@webpack/common";
import type { ReactNode } from "react";

const Native = VencordNative.pluginHelpers.ChatFlames as PluginNative<typeof import("./native")>;

const DEFAULT_SERVER_URL = "https://qualcord.quadled.de/flame";
const STORAGE_KEY = "Qualcord_ChatFlames_v2";
const cl = classNameFactory("vc-chatflames-");

export interface FlameRecord {
    streak: number;
    lastCompletedDay: string | null;
    meTodayDay: string | null;
    themTodayDay: string | null;
    lastActivityAt: number;
    lastSource: "message" | "talk";
    restoredByAdmin?: boolean;
}

type FlameVisualState = "active" | "pending" | "expiring" | "starting" | "expired";

interface FlameEvaluation {
    state: FlameVisualState;
    streak: number;
    tooltip: string;
}

const settings = definePluginSettings({
    serverUrl: {
        type: OptionType.STRING,
        description: "Webspace Server-URL fuer gemeinsamen Sync & Admin-Dashboard",
        default: DEFAULT_SERVER_URL,
        restartNeeded: false
    },
    countMessages: {
        type: OptionType.BOOLEAN,
        description: "DM-Nachrichten (mindestens 1x pro Tag) für die Flamme zählen",
        default: true
    },
    countVoiceTalks: {
        type: OptionType.BOOLEAN,
        description: "Gemeinsame Calls & Voice-Talks für die Flamme zählen",
        default: true
    },
    mutualFlames: {
        type: OptionType.BOOLEAN,
        description: "Beide Seiten müssen am Tag 1x schreiben oder zusammen talken, damit die richtige orange Flamme leuchtet",
        default: true
    },
    showGrayStartingFlame: {
        type: OptionType.BOOLEAN,
        description: "Graue Flamme & grauen Dot schon anzeigen, wenn erst eine Person heute geschrieben hat",
        default: true
    },
    showExpiredFlames: {
        type: OptionType.BOOLEAN,
        description: "Abgelaufene Flammen in Discord grau anzeigen (inkl. grauem Dot)",
        default: true
    },
    minTalkSeconds: {
        type: OptionType.SLIDER,
        description: "Mindestdauer (Sekunden) im selben Talk/Call, bis die Flamme für heute zählt",
        markers: [0, 10, 15, 30, 60, 120],
        default: 15,
        stickToMarkers: false
    },
    expiringHoursBeforeMidnight: {
        type: OptionType.SLIDER,
        description: "Stunden vor Mitternacht, ab denen eine offene Flamme als 'löscht aus' pulsiert (24 = ganzer Tag)",
        markers: [3, 6, 12, 18, 24],
        default: 24,
        stickToMarkers: false
    },
    dotPosition: {
        type: OptionType.SELECT,
        description: "Position des orangenen Flammen-Dots auf dem Avatar",
        options: [
            { label: "Unten links (direkt gegenüber vom Online/Offline-Dot)", value: "bottom-left", default: true },
            { label: "Oben links (diagonal gegenüber)", value: "top-left" }
        ]
    },
    showInDmList: {
        type: OptionType.BOOLEAN,
        description: "Orangenen Flammen-Dot in der DM-Liste anzeigen",
        default: true
    },
    showInMemberList: {
        type: OptionType.BOOLEAN,
        description: "Orangenen Flammen-Dot in Server-Mitgliederlisten anzeigen",
        default: true
    },
    showCountBadgeInList: {
        type: OptionType.BOOLEAN,
        description: "Flammen-Anzahl (🔥 X) zusätzlich neben Namen in DM- & Mitgliederliste anzeigen",
        default: true
    },
    showCountInProfile: {
        type: OptionType.BOOLEAN,
        description: "Flammen-Anzahl (🔥 X) im Profil-Panel / Popout neben dem Namen anzeigen",
        default: true
    },
    showStreakNumber: {
        type: OptionType.BOOLEAN,
        description: "Anzahl der Flammen-Tage direkt im Avatar-Dot anzeigen statt nur im Tooltip",
        default: false
    }
});

let flamesCache: Record<string, FlameRecord> = {};
let cacheLoaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let talkPollTimer: ReturnType<typeof setInterval> | null = null;
let syncTimer: ReturnType<typeof setInterval> | null = null;
let midnightRefreshTimer: ReturnType<typeof setInterval> | null = null;
let lastServerRev = "";
let lastSyncUserId = "";
let lastPollAt = 0;
let syncInFlight = false;

const listeners = new Set<() => void>();
const activeTalkStarts = new Map<string, number>();
const serverSyncedIds = new Set<string>();
const seededToServerIds = new Set<string>();

function notifyListeners() {
    for (const listener of listeners) {
        try {
            listener();
        } catch {}
    }
}

function getDayKey(date = new Date()): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function shiftDay(dayKey: string, deltaDays: number): string {
    const [y, m, d] = dayKey.split("-").map(Number);
    if (!y || !m || !d) return dayKey;
    return getDayKey(new Date(y, m - 1, d + deltaDays));
}

function getServerBaseUrl(): string | null {
    const raw = (settings.store.serverUrl || "").trim();
    const effective = !raw || raw.includes("onlylala187.workers.dev") ? DEFAULT_SERVER_URL : raw;
    if (!effective) return null;
    const upgraded = effective.replace(/^http:\/\/qualcord\.quadled\.de\b/i, "https://qualcord.quadled.de");
    const withProto = /^https?:\/\//i.test(upgraded) ? upgraded : `https://${upgraded}`;
    return withProto.replace(/\/+$/, "");
}

async function serverRequest(path: string, method: "GET" | "POST", payload?: unknown): Promise<{ ok: boolean; status: number; data: any; } | null> {
    const base = getServerBaseUrl();
    if (!base) return null;
    const url = `${base}${path}`;
    const body = payload !== undefined ? JSON.stringify(payload) : undefined;

    try {
        if (Native?.syncRequest) {
            return await Native.syncRequest(url, method, body);
        }
        const res = await fetch(url, {
            method,
            headers: body ? { "Content-Type": "application/json" } : undefined,
            body
        });
        const data = await res.json().catch(() => null);
        return { ok: res.ok, status: res.status, data };
    } catch {
        return null;
    }
}

async function fetchFlamesFromServer(force = false) {
    const meId = UserStore?.getCurrentUser?.()?.id;
    if (!meId || !getServerBaseUrl() || syncInFlight) return;

    if (lastSyncUserId !== meId) {
        lastSyncUserId = meId;
        lastServerRev = "";
    }

    const now = Date.now();
    const isFocused = WindowStore?.isFocused?.() ?? true;
    const minInterval = isFocused ? 2500 : 12000;
    if (!force && now - lastPollAt < minInterval) return;

    syncInFlight = true;
    lastPollAt = now;
    try {
        const revParam = !force && lastServerRev ? `&rev=${encodeURIComponent(lastServerRev)}` : "";
        const res = await serverRequest(`/api/flames.php?userId=${encodeURIComponent(meId)}${revParam}`, "GET");
        if (!res?.ok || !res.data?.ok) return;

        if (typeof res.data.rev === "string" && res.data.rev) {
            lastServerRev = res.data.rev;
        }
        if (res.data.unchanged || !Array.isArray(res.data.flames)) return;

        let changed = false;
        const seenFromServer = new Set<string>();

        for (const remote of res.data.flames) {
            const otherId = String(remote?.otherId || "");
            if (!otherId) continue;
            seenFromServer.add(otherId);

            const nextRec: FlameRecord = {
                streak: Math.max(0, Number(remote.streak) || 0),
                lastCompletedDay: remote.lastCompletedDay ?? null,
                meTodayDay: remote.meTodayDay ?? null,
                themTodayDay: remote.themTodayDay ?? null,
                lastActivityAt: Number(remote.lastActivityAt) || 0,
                lastSource: remote.lastSource === "talk" ? "talk" : "message",
                restoredByAdmin: Boolean(remote.restoredByAdmin)
            };

            const local = flamesCache[otherId];
            const localIsNewerOrHigher = Boolean(
                local
                && !nextRec.restoredByAdmin
                && local.streak > nextRec.streak
                && (local.lastCompletedDay ?? "") >= (nextRec.lastCompletedDay ?? "")
            );

            if (localIsNewerOrHigher && !seededToServerIds.has(otherId)) {
                void seedLocalFlameToServer(otherId, local);
                continue;
            }

            const differs = !local
                || local.streak !== nextRec.streak
                || local.lastCompletedDay !== nextRec.lastCompletedDay
                || local.meTodayDay !== nextRec.meTodayDay
                || local.themTodayDay !== nextRec.themTodayDay
                || local.lastSource !== nextRec.lastSource
                || Boolean(local.restoredByAdmin) !== Boolean(nextRec.restoredByAdmin);

            if (differs) {
                flamesCache[otherId] = nextRec;
                changed = true;
            }
        }

        // Remove pairs that were previously on server and deleted by an admin
        for (const oldId of Array.from(serverSyncedIds)) {
            if (!seenFromServer.has(oldId)) {
                if (flamesCache[oldId]) {
                    delete flamesCache[oldId];
                    changed = true;
                }
                serverSyncedIds.delete(oldId);
            }
        }

        for (const id of seenFromServer) {
            serverSyncedIds.add(id);
        }

        // Upload local flames that do not exist on the Webspace yet
        for (const [localId, localRec] of Object.entries(flamesCache)) {
            if (seenFromServer.has(localId) || serverSyncedIds.has(localId) || seededToServerIds.has(localId)) continue;
            if (!evaluateFlame(localId)) continue;
            void seedLocalFlameToServer(localId, localRec);
        }

        if (changed) {
            notifyListeners();
            scheduleSave();
        }
    } finally {
        syncInFlight = false;
    }
}

async function seedLocalFlameToServer(targetId: string, rec: FlameRecord) {
    const me = UserStore?.getCurrentUser?.();
    if (!me?.id || !getServerBaseUrl()) return;

    const today = getDayKey();
    const bothToday = rec.meTodayDay === today && rec.themTodayDay === today;
    const who: "me" | "them" | "both" = bothToday
        ? "both"
        : rec.meTodayDay === today
            ? "me"
            : rec.themTodayDay === today
                ? "them"
                : "both";
    const day = (rec.meTodayDay === today || rec.themTodayDay === today)
        ? today
        : (rec.lastCompletedDay ?? today);

    const target = UserStore?.getUser?.(targetId);
    const res = await serverRequest("/api/flames.php", "POST", {
        action: "seed",
        userId: me.id,
        targetId,
        userName: me.globalName || me.username || "",
        targetName: target?.globalName || target?.username || "",
        who,
        source: rec.lastSource,
        day,
        streak: rec.streak,
        lastCompletedDay: rec.lastCompletedDay,
        meTodayDay: rec.meTodayDay,
        themTodayDay: rec.themTodayDay,
        requireBothSides: settings.store.mutualFlames
    });

    if (res?.ok && res.data?.ok && res.data.flame) {
        seededToServerIds.add(targetId);
        serverSyncedIds.add(targetId);
        if (typeof res.data.rev === "string" && res.data.rev) {
            lastServerRev = res.data.rev;
        }
    }
}

async function pushInteractionToServer(
    targetId: string,
    who: "me" | "them" | "both",
    source: "message" | "talk",
    day: string
) {
    const me = UserStore?.getCurrentUser?.();
    if (!me?.id || !getServerBaseUrl()) return;

    const target = UserStore?.getUser?.(targetId);
    const res = await serverRequest("/api/flames.php", "POST", {
        userId: me.id,
        targetId,
        userName: me.globalName || me.username || "",
        targetName: target?.globalName || target?.username || "",
        who,
        source,
        day,
        requireBothSides: settings.store.mutualFlames
    });

    if (res?.ok && res.data?.ok && res.data.flame) {
        const f = res.data.flame;
        if (typeof res.data.rev === "string" && res.data.rev) {
            lastServerRev = res.data.rev;
        }
        serverSyncedIds.add(targetId);
        flamesCache[targetId] = {
            streak: Math.max(0, Number(f.streak) || 0),
            lastCompletedDay: f.lastCompletedDay ?? null,
            meTodayDay: f.meTodayDay ?? null,
            themTodayDay: f.themTodayDay ?? null,
            lastActivityAt: Number(f.lastActivityAt) || Date.now(),
            lastSource: f.lastSource === "talk" ? "talk" : source,
            restoredByAdmin: Boolean(f.restoredByAdmin)
        };
        notifyListeners();
        scheduleSave();
    }
}

function getMsUntilMidnight(now = new Date()): number {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return Math.max(0, midnight.getTime() - now.getTime());
}

function formatRemaining(ms: number): string {
    const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) return `${hours} Std. ${minutes} Min.`;
    return `${minutes} Min.`;
}

function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveTimer = null;
        DataStore.set(STORAGE_KEY, flamesCache).catch(() => {});
    }, 400);
}

async function ensureCacheLoaded() {
    if (cacheLoaded) return;
    cacheLoaded = true;
    try {
        const stored = await DataStore.get<Record<string, FlameRecord>>(STORAGE_KEY);
        if (stored && typeof stored === "object") {
            flamesCache = { ...stored };
        }
        const legacy = await DataStore.get<Record<string, FlameRecord>>("Qualcord_ChatFlames_v1");
        if (legacy && typeof legacy === "object") {
            for (const [uid, rec] of Object.entries(legacy)) {
                if (!rec || typeof rec !== "object") continue;
                // Only migrate real multi-day streaks or genuine mutual entries from v1
                const isMutual = Boolean(rec.meTodayDay && rec.themTodayDay && rec.meTodayDay === rec.themTodayDay);
                if (rec.streak >= 2 || isMutual) {
                    const cur = flamesCache[uid];
                    if (!cur || rec.streak > cur.streak) {
                        flamesCache[uid] = rec;
                    }
                }
            }
        }
        notifyListeners();
    } catch {}
}

function isDayCompleted(rec: FlameRecord, day: string, requireBoth: boolean): boolean {
    if (requireBoth) {
        return rec.meTodayDay === day && rec.themTodayDay === day;
    }
    return rec.meTodayDay === day || rec.themTodayDay === day;
}

function recordInteraction(
    userId: string,
    who: "me" | "them" | "both",
    source: "message" | "talk",
    timestampMs = Date.now(),
    allowOlderSeed = false
) {
    if (!userId) return;
    const meId = UserStore?.getCurrentUser?.()?.id;
    if (meId && userId === meId) return;

    const targetUser = UserStore?.getUser?.(userId);
    if (targetUser?.bot || targetUser?.system) return;

    const day = getDayKey(new Date(timestampMs));
    const today = getDayKey();
    if (!allowOlderSeed && day !== today) return;

    const prevDay = shiftDay(day, -1);
    const rec: FlameRecord = flamesCache[userId]
        ? { ...flamesCache[userId] }
        : {
            streak: 0,
            lastCompletedDay: null,
            meTodayDay: null,
            themTodayDay: null,
            lastActivityAt: 0,
            lastSource: source
        };

    // Do not regress an already newer record when seeding from cached history
    if (allowOlderSeed && rec.lastCompletedDay && rec.lastCompletedDay > day) {
        return;
    }

    if (rec.lastCompletedDay && rec.lastCompletedDay !== day && rec.lastCompletedDay < prevDay) {
        rec.streak = 0;
    }

    let changed = false;
    let shouldPushToServer = false;

    if ((who === "me" || who === "both") && rec.meTodayDay !== day) {
        rec.meTodayDay = day;
        changed = true;
        shouldPushToServer = true;
    }
    if ((who === "them" || who === "both") && rec.themTodayDay !== day) {
        rec.themTodayDay = day;
        changed = true;
        shouldPushToServer = true;
    }

    const completed = isDayCompleted(rec, day, settings.store.mutualFlames);
    if (completed && rec.lastCompletedDay !== day) {
        rec.streak = rec.lastCompletedDay === prevDay ? Math.max(1, rec.streak + 1) : 1;
        rec.lastCompletedDay = day;
        rec.restoredByAdmin = false;
        changed = true;
        shouldPushToServer = true;
    }

    if (shouldPushToServer && timestampMs > rec.lastActivityAt) {
        rec.lastActivityAt = timestampMs;
        rec.lastSource = source;
        changed = true;
    }

    if (changed) {
        flamesCache[userId] = rec;
        notifyListeners();
        scheduleSave();
        if (!allowOlderSeed && shouldPushToServer) {
            void pushInteractionToServer(userId, who, source, day);
        }
    }
}

function evaluateFlame(userId?: string): FlameEvaluation | null {
    if (!userId) return null;
    const rec = flamesCache[userId];
    if (!rec) return null;

    const now = new Date();
    const today = getDayKey(now);
    const yesterday = shiftDay(today, -1);
    const requireBoth = settings.store.mutualFlames;

    const bothDoneToday = rec.meTodayDay === today && rec.themTodayDay === today;
    const oneSideToday = rec.meTodayDay === today || rec.themTodayDay === today;
    const isGenuineToday = rec.lastCompletedDay === today
        && rec.streak >= 1
        && (!requireBoth || rec.restoredByAdmin || bothDoneToday || rec.lastSource === "talk" || rec.streak > 1);

    // 1. Completed for today -> bright steady orange dot & orange flame
    if (isGenuineToday) {
        const daysText = rec.streak === 1 ? "1 Tag" : `${rec.streak} Tage`;
        const sourceText = rec.lastSource === "talk" ? "heute zusammen getalkt" : "heute geschrieben";
        return {
            state: "active",
            streak: rec.streak,
            tooltip: `🔥 Flamme aktiv (${daysText}) • ${sourceText}`
        };
    }

    // 2. Active yesterday, not yet completed today -> expiring warning or pending
    if (rec.lastCompletedDay === yesterday && rec.streak >= 1) {
        const msLeft = getMsUntilMidnight(now);
        const hoursLeft = msLeft / 3600000;
        const isExpiring = hoursLeft <= settings.store.expiringHoursBeforeMidnight;
        const daysText = rec.streak === 1 ? "1 Tag" : `${rec.streak} Tage`;

        let waitingNote = "Heute noch schreiben oder talken!";
        if (requireBoth) {
            const meDone = rec.meTodayDay === today;
            const themDone = rec.themTodayDay === today;
            if (meDone && !themDone) waitingNote = "Du hast heute schon geschrieben – warte auf Antwort";
            else if (!meDone && themDone) waitingNote = "Hat dir heute geschrieben – antworte oder talke noch!";
        }

        return {
            state: isExpiring ? "expiring" : "pending",
            streak: rec.streak,
            tooltip: `⏳ Flamme löscht in ${formatRemaining(msLeft)} aus! (${daysText}) • ${waitingNote}`
        };
    }

    // 3. One side wrote today before a streak started (or legacy 1-sided Day-1) -> GRAY starting flame
    if (requireBoth && oneSideToday) {
        if (!settings.store.showGrayStartingFlame) return null;
        const meDone = rec.meTodayDay === today;
        return {
            state: "starting",
            streak: 0,
            tooltip: meDone
                ? "🩶 Flamme startet – Warte auf Antwort, dann erscheint die richtige 🔥 1!"
                : "🩶 Flamme startet – Schreib heute noch zurück, dann erscheint die richtige 🔥 1!"
        };
    }

    // 4. Expired flame (previous streak broken before yesterday) -> GRAY expired flame & dot
    if (settings.store.showExpiredFlames && rec.streak >= 1 && rec.lastCompletedDay && rec.lastCompletedDay < yesterday) {
        const daysText = rec.streak === 1 ? "1 Tag" : `${rec.streak} Tage`;
        return {
            state: "expired",
            streak: rec.streak,
            tooltip: `🩶 Flamme abgelaufen (war ${daysText}) • Schreib/talk wieder für Tag 1 oder rette sie im Admin-Dashboard`
        };
    }

    return null;
}

function bootstrapFromCachedHistory() {
    try {
        const meId = UserStore?.getCurrentUser?.()?.id;
        if (!meId) return;

        const today = getDayKey();
        const yesterday = shiftDay(today, -1);
        const channels = ChannelStore?.getSortedPrivateChannels?.() ?? [];

        for (const channel of channels) {
            if (!channel?.isDM?.() || channel.isSystemDM?.()) continue;
            const otherId = channel.getRecipientId?.();
            if (!otherId) continue;

            const existing = flamesCache[otherId];
            if (existing?.lastCompletedDay === today) continue;

            const dayRoles = new Map<string, { me: boolean; them: boolean; lastAt: number; }>();
            const messages = MessageStore?.getMessages?.(channel.id)?._array ?? [];

            for (const msg of messages) {
                const authorId = msg?.author?.id;
                if (!authorId || msg.author?.bot) continue;
                if (authorId !== meId && authorId !== otherId) continue;

                const ts = msg.timestamp ? new Date(msg.timestamp as any).getTime() : NaN;
                if (Number.isNaN(ts)) continue;

                const day = getDayKey(new Date(ts));
                const entry = dayRoles.get(day) ?? { me: false, them: false, lastAt: 0 };
                if (authorId === meId) entry.me = true;
                else entry.them = true;
                if (ts > entry.lastAt) entry.lastAt = ts;
                dayRoles.set(day, entry);
            }

            if (dayRoles.size === 0) continue;

            const requireBoth = settings.store.mutualFlames;
            const completedDays = new Set<string>();
            for (const [day, entry] of dayRoles.entries()) {
                if (requireBoth ? (entry.me && entry.them) : (entry.me || entry.them)) {
                    completedDays.add(day);
                }
            }

            let anchorDay: string | null = null;
            if (completedDays.has(today)) anchorDay = today;
            else if (completedDays.has(yesterday)) anchorDay = yesterday;

            if (anchorDay) {
                let streak = 1;
                let cursor = shiftDay(anchorDay, -1);
                while (completedDays.has(cursor)) {
                    streak++;
                    cursor = shiftDay(cursor, -1);
                }

                const todayEntry = dayRoles.get(today);
                const anchorEntry = dayRoles.get(anchorDay);
                const prevStreak = existing?.lastCompletedDay === anchorDay ? existing.streak : 0;

                if (!existing || !existing.lastCompletedDay || existing.lastCompletedDay < anchorDay || streak > prevStreak) {
                    flamesCache[otherId] = {
                        streak: Math.max(streak, prevStreak),
                        lastCompletedDay: anchorDay,
                        meTodayDay: todayEntry?.me ? today : existing?.meTodayDay ?? null,
                        themTodayDay: todayEntry?.them ? today : existing?.themTodayDay ?? null,
                        lastActivityAt: Math.max(existing?.lastActivityAt ?? 0, anchorEntry?.lastAt ?? 0),
                        lastSource: existing?.lastSource ?? "message"
                    };
                }
            } else if (dayRoles.has(today) && requireBoth) {
                const todayEntry = dayRoles.get(today)!;
                flamesCache[otherId] = {
                    streak: existing?.streak ?? 0,
                    lastCompletedDay: existing?.lastCompletedDay ?? null,
                    meTodayDay: todayEntry.me ? today : existing?.meTodayDay ?? null,
                    themTodayDay: todayEntry.them ? today : existing?.themTodayDay ?? null,
                    lastActivityAt: Math.max(existing?.lastActivityAt ?? 0, todayEntry.lastAt),
                    lastSource: "message"
                };
            }
        }

        notifyListeners();
        scheduleSave();
    } catch {}
}

function scanCurrentVoiceTalk() {
    if (!settings.store.countVoiceTalks) return;

    const myId = UserStore?.getCurrentUser?.()?.id;
    const myVoiceChannelId = SelectedChannelStore?.getVoiceChannelId?.();

    if (!myId || !myVoiceChannelId) {
        activeTalkStarts.clear();
        return;
    }

    const voiceStates = VoiceStateStore?.getVoiceStatesForChannel?.(myVoiceChannelId);
    if (!voiceStates || typeof voiceStates !== "object") return;

    const now = Date.now();
    const minMs = Math.max(0, settings.store.minTalkSeconds) * 1000;
    const presentUsers = new Set<string>();

    for (const key of Object.keys(voiceStates)) {
        const vs = (voiceStates as Record<string, any>)[key];
        const uid = vs?.userId ?? key;
        if (!uid || uid === myId) continue;

        const user = UserStore?.getUser?.(uid);
        if (user?.bot || user?.system) continue;

        presentUsers.add(uid);

        if (!activeTalkStarts.has(uid)) {
            activeTalkStarts.set(uid, now);
        }

        const startedAt = activeTalkStarts.get(uid)!;
        if (now - startedAt >= minMs) {
            recordInteraction(uid, "both", "talk", now);
        }
    }

    for (const trackedUid of Array.from(activeTalkStarts.keys())) {
        if (!presentUsers.has(trackedUid)) {
            activeTalkStarts.delete(trackedUid);
        }
    }
}

function FlameAvatarWrapper({
    userId,
    source,
    children
}: {
    userId?: string;
    source: "dm" | "member";
    children: ReactNode;
}) {
    const [, setTick] = useState(0);

    useEffect(() => {
        const onUpdate = () => setTick(t => t + 1);
        listeners.add(onUpdate);
        return () => {
            listeners.delete(onUpdate);
        };
    }, []);

    const showHere = source === "dm" ? settings.store.showInDmList : settings.store.showInMemberList;
    if (!userId || !showHere) {
        return <>{children}</>;
    }

    const evaluation = evaluateFlame(userId);
    if (!evaluation) {
        return <>{children}</>;
    }

    const pos = settings.store.dotPosition || "bottom-left";
    const isGray = evaluation.state === "starting" || evaluation.state === "expired";
    const showNumber = settings.store.showStreakNumber && evaluation.streak > 0;
    const stateClass = isGray ? "dot--gray" : `dot--${evaluation.state}`;

    const dotClass = showNumber
        ? cl("count-pill", pos === "top-left" && "count-pill--top-left", stateClass)
        : cl("dot", `dot--${pos}`, stateClass);

    return (
        <div className={cl("avatar-wrap")}>
            {children}
            <Tooltip text={evaluation.tooltip} position="top">
                {tooltipProps => (
                    <span
                        {...tooltipProps}
                        className={dotClass}
                        aria-label={evaluation.tooltip}
                    >
                        {showNumber ? evaluation.streak : null}
                    </span>
                )}
            </Tooltip>
        </div>
    );
}

function FlameCountBadge({ userId, compact = false }: { userId?: string; compact?: boolean; }) {
    const [, setTick] = useState(0);

    useEffect(() => {
        const onUpdate = () => setTick(t => t + 1);
        listeners.add(onUpdate);
        return () => {
            listeners.delete(onUpdate);
        };
    }, []);

    const evaluation = evaluateFlame(userId);
    if (!evaluation) return null;

    const isGray = evaluation.state === "starting" || evaluation.state === "expired";
    const icon = evaluation.state === "expiring" ? "⏳" : "🔥";
    const label = evaluation.streak > 0 ? `${icon} ${evaluation.streak}` : icon;

    return (
        <Tooltip text={evaluation.tooltip} position="top">
            {tooltipProps => (
                <span
                    {...tooltipProps}
                    className={cl(
                        "inline-badge",
                        evaluation.state === "expiring" && "inline-badge--expiring",
                        isGray && "inline-badge--gray",
                        compact && "inline-badge--compact"
                    )}
                    aria-label={evaluation.tooltip}
                >
                    {label}
                </span>
            )}
        </Tooltip>
    );
}

const userContextMenuPatch: NavContextMenuPatchCallback = (children, { user }) => {
    if (!user?.id || user.bot || user.id === UserStore?.getCurrentUser?.()?.id) return;

    const rec = flamesCache[user.id];
    const evalState = evaluateFlame(user.id);
    if (!rec && !evalState) return;

    const group = findGroupChildrenByChildId("close-dm", children) ?? findGroupChildrenByChildId("note", children);
    if (!group) return;

    group.push(
        <Menu.MenuItem
            id="vc-chatflames-reset"
            label={evalState ? `Flamme zurücksetzen (${evalState.streak} Tage)` : "Flamme-Verlauf löschen"}
            color="danger"
            action={() => {
                delete flamesCache[user.id];
                notifyListeners();
                scheduleSave();
                showToast({ text: "Flamme zurückgesetzt.", variant: "default" });
            }}
        />
    );
};

export default definePlugin({
    name: "ChatFlames",
    description: "Snapchat-ähnliches Flammen-System für tägliche DM-Nachrichten & Talks mit orangenem Status-Dot gegenüber vom Online/Offline-Dot.",
    authors: [Devs.Ven],
    tags: ["Friends", "Chat", "Utility"],
    dependencies: ["MemberListDecoratorsAPI", "NicknameIconsAPI"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        "user-context": userContextMenuPatch
    },

    renderMemberListDecorator(props) {
        if (!settings.store.showCountBadgeInList) return null;
        const uid = props.user?.id ?? (props.channel?.isDM?.() ? props.channel.getRecipientId?.() : undefined);
        return <FlameCountBadge userId={uid} compact />;
    },

    renderNicknameIcon(props) {
        if (!settings.store.showCountInProfile) return null;
        return <FlameCountBadge userId={props.userId} />;
    },

    patches: [
        {
            find: "PrivateChannel.renderAvatar",
            replacement: {
                match: /(?<=avatar:)(function\(\)\{.{0,1200}?"aria-label":(\i)\.username,statusTooltip:!0\}\)\}\(\))(?=,highlighted:)/,
                replace: '$self.wrapUserAvatar($2?.id,$1,"dm")'
            }
        },
        {
            find: "QuestMembersListPopout",
            replacement: {
                match: /(?<=avatar:)(\(0,\i\.jsx\)\(\i,\{user:(\i),.{0,300}?currentUser:\i\}\))(?=,nameplate:)/,
                replace: '$self.wrapUserAvatar($2?.id,$1,"member")'
            }
        }
    ],

    wrapUserAvatar(userId: string | undefined, avatar: ReactNode, source: "dm" | "member") {
        if (!userId) return avatar;
        return (
            <ErrorBoundary noop>
                <FlameAvatarWrapper userId={userId} source={source}>
                    {avatar}
                </FlameAvatarWrapper>
            </ErrorBoundary>
        );
    },

    flux: {
        async CONNECTION_OPEN() {
            await ensureCacheLoaded();
            bootstrapFromCachedHistory();
            await fetchFlamesFromServer(true);
            scanCurrentVoiceTalk();
        },
        CHANNEL_SELECT() {
            void fetchFlamesFromServer(true);
        },
        MESSAGE_CREATE({ optimistic, type, message, channelId }: { optimistic?: boolean; type?: string; message?: Message; channelId?: string; }) {
            if (!settings.store.countMessages) return;
            if (optimistic || type !== "MESSAGE_CREATE" || !message || message.state === "SENDING") return;
            if (message.author?.bot || message.author?.system) return;
            if (!channelId) return;

            const channel = ChannelStore?.getChannel?.(channelId);
            if (!channel?.isDM?.() || channel.isSystemDM?.()) return;

            const otherId = channel.getRecipientId?.();
            const meId = UserStore?.getCurrentUser?.()?.id;
            if (!otherId || !meId) return;

            const authorId = message.author?.id;
            if (authorId !== meId && authorId !== otherId) return;

            const who = authorId === meId ? "me" : "them";
            const ts = message.timestamp ? new Date(message.timestamp as any).getTime() : Date.now();
            recordInteraction(otherId, who, "message", Number.isNaN(ts) ? Date.now() : ts);
        },
        VOICE_STATE_UPDATES() {
            scanCurrentVoiceTalk();
        }
    },

    onWindowFocusChange() {
        if (WindowStore?.isFocused?.()) {
            void fetchFlamesFromServer(true);
        }
    },

    async start() {
        await ensureCacheLoaded();
        bootstrapFromCachedHistory();
        await fetchFlamesFromServer(true);
        scanCurrentVoiceTalk();

        WindowStore?.addChangeListener?.(this.onWindowFocusChange);
        talkPollTimer = setInterval(scanCurrentVoiceTalk, 5000);
        syncTimer = setInterval(() => void fetchFlamesFromServer(false), 3000);
        midnightRefreshTimer = setInterval(notifyListeners, 60000);
    },

    stop() {
        WindowStore?.removeChangeListener?.(this.onWindowFocusChange);
        if (talkPollTimer) {
            clearInterval(talkPollTimer);
            talkPollTimer = null;
        }
        if (syncTimer) {
            clearInterval(syncTimer);
            syncTimer = null;
        }
        if (midnightRefreshTimer) {
            clearInterval(midnightRefreshTimer);
            midnightRefreshTimer = null;
        }
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        activeTalkStarts.clear();
    }
});
