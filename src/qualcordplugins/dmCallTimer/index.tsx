/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { formatDuration } from "@utils/text";
import definePlugin, { OptionType } from "@utils/types";
import { Channel } from "@vencord/discord-types";
import {
    CallStore,
    SelectedChannelStore,
    Tooltip,
    useEffect,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

const cl = classNameFactory("vc-dm-call-timer-");
const DISCORD_EPOCH = 1420070400000n;

interface CallStoreLike {
    getCall?(channelId: string): {
        channelId?: string;
        messageId?: string | null;
        region?: string | null;
        unavailable?: boolean;
        ringing?: string[];
    } | undefined;
    getMessageId?(channelId: string): string | null | undefined;
    isCallActive?(channelId: string, messageId?: string | null): boolean;
}

const callStore = CallStore as unknown as CallStoreLike;

// Fallback start timestamps for calls where Discord hasn't exposed a messageId yet
const fallbackStartTimes = new Map<string, number>();

export const settings = definePluginSettings({
    showInHeader: {
        type: OptionType.BOOLEAN,
        description: "Zeigt die laufende Call-Dauer direkt neben dem DM- oder Gruppennamen im Header an.",
        default: true,
    },
    showInDmList: {
        type: OptionType.BOOLEAN,
        description: "Zeigt die laufende Call-Dauer auch kompakt in der DM-Seitenleiste an.",
        default: true,
    },
    showOnlyWhenJoined: {
        type: OptionType.BOOLEAN,
        description: "Timer nur anzeigen, wenn du selbst im jeweiligen Call bist.",
        default: false,
    },
    showSeconds: {
        type: OptionType.BOOLEAN,
        description: "Sekunden im Call-Timer anzeigen (MM:SS statt nur Minuten).",
        default: true,
    },
});

function snowflakeToTimestamp(id: string | null | undefined): number | null {
    if (!id || !/^\d{17,21}$/.test(id)) return null;
    try {
        return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
    } catch {
        return null;
    }
}

function getParticipantIds(channelId: string): string[] {
    const states = VoiceStateStore?.getVoiceStatesForChannel?.(channelId) as Record<string, unknown> | undefined;
    return states ? Object.keys(states) : [];
}

function getActiveCallState(channelId: string) {
    const call = callStore?.getCall?.(channelId);
    const callActive = Boolean(
        callStore?.isCallActive?.(channelId)
        ?? (call != null && !call.unavailable && call.region != null)
    );
    const participantIds = getParticipantIds(channelId);
    const active = callActive || participantIds.length > 0;

    if (!active) {
        fallbackStartTimes.delete(channelId);
        return { active: false, startTime: null as number | null, participantIds };
    }

    const messageId = callStore?.getMessageId?.(channelId) ?? call?.messageId ?? null;
    let startTime = snowflakeToTimestamp(messageId);

    if (startTime == null) {
        if (!fallbackStartTimes.has(channelId)) {
            fallbackStartTimes.set(channelId, Date.now());
        }
        startTime = fallbackStartTimes.get(channelId)!;
    } else {
        fallbackStartTimes.set(channelId, startTime);
    }

    return { active: true, startTime, participantIds };
}

function formatElapsed(ms: number, withSeconds: boolean): string {
    const clamped = Math.max(0, ms);
    if (withSeconds) {
        return formatDuration(clamped, false);
    }

    const totalMinutes = Math.floor(clamped / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function formatTooltip(startTime: number, participantIds: string[]): string {
    const startedAt = new Date(startTime).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
    });

    const names = participantIds
        .map(id => {
            const user = UserStore.getUser(id);
            return user?.globalName || user?.username || null;
        })
        .filter((n): n is string => Boolean(n));

    if (names.length === 0 && participantIds.length === 0) {
        return `Aktiver Call seit ${startedAt}`;
    }

    const count = Math.max(names.length, participantIds.length);
    const shown = names.slice(0, 5).join(", ");
    const suffix = names.length > 5 ? ` +${names.length - 5}` : "";
    const countLabel = count === 1 ? "1 Person im Call" : `${count} Personen im Call`;

    return shown
        ? `Call läuft seit ${startedAt} • ${countLabel} (${shown}${suffix})`
        : `Call läuft seit ${startedAt} • ${countLabel}`;
}

function PhoneIcon() {
    return (
        <svg
            className={cl("icon")}
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
        >
            <path d="M13 2a1 1 0 0 1 1-1 9 9 0 0 1 9 9 1 1 0 1 1-2 0 7 7 0 0 0-7-7 1 1 0 0 1-1-1Zm0 4a1 1 0 0 1 1-1 5 5 0 0 1 5 5 1 1 0 1 1-2 0 3 3 0 0 0-3-3 1 1 0 0 1-1-1ZM6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.01l-2.2 2.2Z" />
        </svg>
    );
}

function DmCallDurationBadge({ channel, variant }: { channel: Channel; variant: "header" | "list"; }) {
    const { showInHeader, showInDmList, showOnlyWhenJoined, showSeconds } = settings.use([
        "showInHeader",
        "showInDmList",
        "showOnlyWhenJoined",
        "showSeconds"
    ]);

    const enabledForVariant = variant === "header" ? showInHeader : showInDmList;

    const callState = useStateFromStores(
        [CallStore, VoiceStateStore, SelectedChannelStore],
        () => {
            if (!enabledForVariant || !channel?.id) {
                return { active: false, startTime: null as number | null, participantIds: [] as string[], joined: false };
            }

            const state = getActiveCallState(channel.id);
            const joined = SelectedChannelStore.getVoiceChannelId() === channel.id;
            return { ...state, joined };
        },
        [channel?.id, enabledForVariant]
    );

    const [, setTick] = useState(0);

    const shouldShow = enabledForVariant
        && callState.active
        && callState.startTime != null
        && (!showOnlyWhenJoined || callState.joined);

    useEffect(() => {
        if (!shouldShow || callState.startTime == null) return;

        const intervalMs = showSeconds ? 1000 : 15_000;
        const timer = window.setInterval(() => {
            setTick(t => (t + 1) % 1_000_000);
        }, intervalMs);

        return () => window.clearInterval(timer);
    }, [shouldShow, callState.startTime, showSeconds]);

    if (!shouldShow || callState.startTime == null) return null;

    const formatted = formatElapsed(Date.now() - callState.startTime, showSeconds);
    const tooltipText = formatTooltip(callState.startTime, callState.participantIds);

    if (variant === "list") {
        return (
            <Tooltip text={tooltipText} position="top">
                {tooltipProps => (
                    <span {...tooltipProps} className={cl("list-badge")}>
                        {formatted}
                    </span>
                )}
            </Tooltip>
        );
    }

    return (
        <Tooltip text={tooltipText} position="bottom">
            {tooltipProps => (
                <div
                    {...tooltipProps}
                    className={cl("pill")}
                    onClick={e => e.stopPropagation()}
                    aria-label={tooltipText}
                >
                    <span className={cl("dot")} aria-hidden="true" />
                    <PhoneIcon />
                    <span>{formatted}</span>
                </div>
            )}
        </Tooltip>
    );
}

export default definePlugin({
    name: "DMCallTimer",
    description: "Zeigt live neben dem DM- oder Gruppennamen an, wie lange bereits ein Call in diesem Channel läuft.",
    authors: [Devs.Qualcord],
    tags: ["Voice", "Appearance", "Utility"],
    settings,

    patches: [
        // Header bar beside DM / Group DM name (right after title/edit pill)
        {
            find: "Missing channel in Channel.renderHeaderToolbar",
            replacement: {
                match: /\(0,\i\.\i\)\(\{channel:(\i),channelName:\i,parentChannel:\i,guild:\i,hasVideo:\i,isAppChannelChatExpanded:\i,handleContextMenu:this\.handleContextMenu,handleParentContextMenu:this\.handleParentContextMenu,handleClick:\i,handleParentClick:\i,renderFollowButton:this\.renderFollowButton\}\)/,
                replace: "$&,$self.renderHeaderCallBadge($1)"
            }
        },
        // DM list row in left sidebar
        {
            find: "PrivateChannel.renderAvatar",
            replacement: {
                match: /null!=(\i)&&\(0,\i\.jsx\)\(\i\.A,\{callMessageId:\1,className:\i\(\)\(\i\.R4,\{[^}]+\}\)\}\)/,
                replace: "$&,$self.renderDmListBadge(arguments[0]?.channel)"
            }
        }
    ],

    flux: {
        CALL_CREATE({ channelId, messageId }: { channelId?: string; messageId?: string | null; }) {
            if (!channelId) return;
            const ts = snowflakeToTimestamp(messageId);
            if (ts != null) fallbackStartTimes.set(channelId, ts);
            else if (!fallbackStartTimes.has(channelId)) fallbackStartTimes.set(channelId, Date.now());
        },
        CALL_UPDATE({ channelId, messageId }: { channelId?: string; messageId?: string | null; }) {
            if (!channelId) return;
            const ts = snowflakeToTimestamp(messageId);
            if (ts != null) fallbackStartTimes.set(channelId, ts);
        },
        CALL_DELETE({ channelId }: { channelId?: string; }) {
            if (channelId) fallbackStartTimes.delete(channelId);
        },
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates?: Array<{ channelId?: string | null; oldChannelId?: string | null; }>; }) {
            if (!Array.isArray(voiceStates)) return;
            for (const state of voiceStates) {
                if (state.channelId) {
                    const msgTs = snowflakeToTimestamp(callStore?.getMessageId?.(state.channelId) ?? callStore?.getCall?.(state.channelId)?.messageId);
                    if (msgTs != null) fallbackStartTimes.set(state.channelId, msgTs);
                    else if (!fallbackStartTimes.has(state.channelId)) fallbackStartTimes.set(state.channelId, Date.now());
                }
                if (state.oldChannelId) {
                    const remaining = getParticipantIds(state.oldChannelId).length;
                    const stillActive = Boolean(callStore?.isCallActive?.(state.oldChannelId));
                    if (remaining === 0 && !stillActive) {
                        fallbackStartTimes.delete(state.oldChannelId);
                    }
                }
            }
        }
    },

    renderHeaderCallBadge(channel: Channel | null | undefined) {
        if (!channel || (!channel.isDM() && !channel.isGroupDM()) || channel.isSystemDM()) {
            return null;
        }

        return (
            <ErrorBoundary noop key={`dm-call-header-${channel.id}`}>
                <DmCallDurationBadge channel={channel} variant="header" />
            </ErrorBoundary>
        );
    },

    renderDmListBadge(channel: Channel | null | undefined) {
        if (!channel || (!channel.isDM() && !channel.isGroupDM()) || channel.isSystemDM()) {
            return null;
        }

        return (
            <ErrorBoundary noop key={`dm-call-list-${channel.id}`}>
                <DmCallDurationBadge channel={channel} variant="list" />
            </ErrorBoundary>
        );
    },
});
