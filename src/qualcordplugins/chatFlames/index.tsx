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
import definePlugin, { OptionType } from "@utils/types";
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
    VoiceStateStore
} from "@webpack/common";
import type { ReactNode } from "react";

const STORAGE_KEY = "Qualcord_ChatFlames_v1";
const DISCORD_EPOCH = 1420070400000n;
const cl = classNameFactory("vc-chatflames-");

export interface FlameRecord {
    streak: number;
    lastCompletedDay: string | null;
    meTodayDay: string | null;
    themTodayDay: string | null;
    lastActivityAt: number;
    lastSource: "message" | "talk";
}

type FlameVisualState = "active" | "pending" | "expiring" | "starting";

interface FlameEvaluation {
    state: FlameVisualState;
    streak: number;
    tooltip: string;
}

const settings = definePluginSettings({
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
    requireBothSides: {
        type: OptionType.BOOLEAN,
        description: "Strenger Snapchat-Modus: Beide Seiten müssen pro Tag 1x schreiben (Talks zählen direkt für beide)",
        default: false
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
let midnightRefreshTimer: ReturnType<typeof setInterval> | null = null;

const listeners = new Set<() => void>();
const activeTalkStarts = new Map<string, number>();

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

function getSnowflakeTimestamp(id?: string | null): number | null {
    if (!id) return null;
    try {
        return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
    } catch {
        return null;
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
            notifyListeners();
        }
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
    if ((who === "me" || who === "both") && rec.meTodayDay !== day) {
        rec.meTodayDay = day;
        changed = true;
    }
    if ((who === "them" || who === "both") && rec.themTodayDay !== day) {
        rec.themTodayDay = day;
        changed = true;
    }

    if (timestampMs > rec.lastActivityAt) {
        rec.lastActivityAt = timestampMs;
        rec.lastSource = source;
        changed = true;
    }

    const completed = isDayCompleted(rec, day, settings.store.requireBothSides);
    if (completed && rec.lastCompletedDay !== day) {
        rec.streak = rec.lastCompletedDay === prevDay ? Math.max(1, rec.streak + 1) : 1;
        rec.lastCompletedDay = day;
        changed = true;
    }

    if (changed) {
        flamesCache[userId] = rec;
        notifyListeners();
        scheduleSave();
    }
}

function evaluateFlame(userId?: string): FlameEvaluation | null {
    if (!userId) return null;
    const rec = flamesCache[userId];
    if (!rec) return null;

    const now = new Date();
    const today = getDayKey(now);
    const yesterday = shiftDay(today, -1);
    const requireBoth = settings.store.requireBothSides;

    // 1. Completed for today -> bright steady orange dot
    if (rec.lastCompletedDay === today && rec.streak >= 1) {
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

    // 3. Strict 2-way mode where one side already wrote today (starting Day 1)
    if (requireBoth && (rec.meTodayDay === today || rec.themTodayDay === today)) {
        const meDone = rec.meTodayDay === today;
        return {
            state: "starting",
            streak: 0,
            tooltip: meDone
                ? "🔥 Flamme startet heute • Warte auf Antwort für Tag 1"
                : "🔥 Flamme wartet auf dich • Antworte heute noch für Tag 1!"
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

            // Fallback to channel.lastMessageId if no messages are loaded in MessageStore yet
            if (dayRoles.size === 0 && channel.lastMessageId) {
                const lastTs = getSnowflakeTimestamp(channel.lastMessageId);
                if (lastTs) {
                    const lastDay = getDayKey(new Date(lastTs));
                    if (lastDay === today || lastDay === yesterday) {
                        dayRoles.set(lastDay, { me: true, them: true, lastAt: lastTs });
                    }
                }
            }

            if (dayRoles.size === 0) continue;

            const requireBoth = settings.store.requireBothSides;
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
    const showNumber = settings.store.showStreakNumber && evaluation.streak > 0;

    const dotClass = showNumber
        ? cl("count-pill", pos === "top-left" && "count-pill--top-left", `dot--${evaluation.state}`)
        : cl("dot", `dot--${pos}`, `dot--${evaluation.state}`);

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
    if (!evaluation || evaluation.streak < 1) return null;

    const icon = evaluation.state === "expiring" ? "⏳" : "🔥";
    return (
        <Tooltip text={evaluation.tooltip} position="top">
            {tooltipProps => (
                <span
                    {...tooltipProps}
                    className={cl(
                        "inline-badge",
                        evaluation.state === "expiring" && "inline-badge--expiring",
                        compact && "inline-badge--compact"
                    )}
                    aria-label={evaluation.tooltip}
                >
                    {icon} {evaluation.streak}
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
            scanCurrentVoiceTalk();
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

    async start() {
        await ensureCacheLoaded();
        bootstrapFromCachedHistory();
        scanCurrentVoiceTalk();

        talkPollTimer = setInterval(scanCurrentVoiceTalk, 5000);
        midnightRefreshTimer = setInterval(notifyListeners, 60000);
    },

    stop() {
        if (talkPollTimer) {
            clearInterval(talkPollTimer);
            talkPollTimer = null;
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
