/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { HeaderBarButton } from "@api/HeaderBar";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { findAll } from "@webpack";
import {
    ContextMenuApi,
    Menu,
    React,
    showToast,
    useEffect,
    useState,
    UserStore,
    VoiceActions,
    VoiceStateStore
} from "@webpack/common";
import type { ComponentType, MouseEvent, SVGProps } from "react";

type FakeMuteMode = "off" | "mute" | "deaf";

const logger = new Logger("FakeMute", "#e4e4e7");

let currentMode: FakeMuteMode = "off";
const listeners = new Set<(mode: FakeMuteMode) => void>();

let rtcConnectionClass: any | undefined;
let lastRtcConnectionInstance: any | undefined;
let originalRtcConnect: ((...args: any[]) => any) | undefined;
let originalRtcSetState: ((...args: any[]) => any) | undefined;
let restoreTimer: ReturnType<typeof setInterval> | undefined;
let restoreBurstTimers: number[] = [];
let syncInFlight = false;

function notifyListeners() {
    for (const listener of listeners) {
        listener(currentMode);
    }
}

function getModeLabel(mode: FakeMuteMode): string {
    switch (mode) {
        case "mute":
            return "Fake Mute (als stumm angezeigt · kann reden)";
        case "deaf":
            return "Fake Full Mute (Full Mute angezeigt · hört alles)";
        default:
            return "Fake Mute: Aus (Normal)";
    }
}

function currentRemoteState() {
    const userId = UserStore.getCurrentUser?.()?.id;
    const state = userId ? VoiceStateStore.getVoiceStateForUser?.(userId) : undefined;
    return {
        selfMute: Boolean(state?.selfMute),
        selfDeaf: Boolean(state?.selfDeaf),
        channelId: state?.channelId as string | undefined
    };
}

function getRtcConnectionClass() {
    if (rtcConnectionClass) return rtcConnectionClass;

    const [mod] = findAll((m: any) => {
        try {
            const candidate = typeof m === "function"
                ? m
                : typeof m?.A === "function"
                    ? m.A
                    : undefined;
            if (!candidate?.prototype) return false;

            const src = Function.prototype.toString.call(candidate);
            return src.includes("RTCConnection._handleConnect")
                && src.includes("_handleDisconnect")
                && src.includes("selectProtocol")
                && typeof candidate.prototype.setState === "function";
        } catch {
            return false;
        }
    });

    rtcConnectionClass = typeof mod === "function" ? mod : mod?.A;
    return rtcConnectionClass;
}

function installRtcTracker() {
    const cls = getRtcConnectionClass();
    const proto = cls?.prototype;
    if (!proto) return;

    if (!originalRtcConnect && typeof proto.connect === "function") {
        originalRtcConnect = proto.connect;
        proto.connect = function (...args: any[]) {
            lastRtcConnectionInstance = this;
            return originalRtcConnect!.apply(this, args);
        };
    }

    if (!originalRtcSetState && typeof proto.setState === "function") {
        originalRtcSetState = proto.setState;
        proto.setState = function (...args: any[]) {
            lastRtcConnectionInstance = this;
            return originalRtcSetState!.apply(this, args);
        };
    }
}

function uninstallRtcTracker() {
    const cls = getRtcConnectionClass();
    const proto = cls?.prototype;
    if (proto && originalRtcConnect) proto.connect = originalRtcConnect;
    if (proto && originalRtcSetState) proto.setState = originalRtcSetState;
    originalRtcConnect = undefined;
    originalRtcSetState = undefined;
}

function getMediaConnection() {
    return lastRtcConnectionInstance?._connection;
}

function callFirstAvailable(connection: any, candidates: string[], value: boolean, invertFor?: string) {
    let ok = false;
    for (const name of candidates) {
        if (typeof connection?.[name] !== "function") continue;
        try {
            connection[name](name === invertFor ? !value : value);
            ok = true;
        } catch { }
    }
    return ok;
}

function forceLocalMedia(options: { muted?: boolean; deafened?: boolean; }) {
    const connection = getMediaConnection();
    if (!connection) return false;

    let ok = false;
    if (options.muted != null) {
        ok = callFirstAvailable(connection, [
            "setSelfMute",
            "setMute",
            "setLocalMute",
            "setInputMuted",
            "setMicrophoneMute",
            "setAudioEnabled"
        ], Boolean(options.muted), "setAudioEnabled") || ok;
    }

    if (options.deafened != null) {
        ok = callFirstAvailable(connection, [
            "setSelfDeaf",
            "setDeaf",
            "setOutputMuted",
            "setAudioOutputMuted",
            "setSpeakerMute"
        ], Boolean(options.deafened)) || ok;
    }

    return ok;
}

function clearRestoreBurst() {
    for (const timer of restoreBurstTimers) window.clearTimeout(timer);
    restoreBurstTimers = [];
}

function scheduleRestoreBurst() {
    clearRestoreBurst();
    if (currentMode === "off") return;

    const delays = [0, 120, 320, 650, 1200, 2200, 3500];
    for (const wait of delays) {
        const timer = window.setTimeout(() => {
            if (currentMode === "off") return;
            forceLocalMedia({
                muted: false,
                deafened: currentMode === "deaf" ? false : undefined
            });
        }, wait);
        restoreBurstTimers.push(timer);
    }
}

function selfCheckLocalMedia() {
    if (currentMode === "off") return;
    const remote = currentRemoteState();
    if (!remote.channelId) return;

    const connection = getMediaConnection();
    if (!connection) return;

    let selfMute: unknown;
    let selfDeaf: unknown;
    try { selfMute = connection.getSelfMute?.(); } catch { }
    try { selfDeaf = connection.getSelfDeaf?.(); } catch { }

    const needsMuteRestore = selfMute === true || selfMute == null;
    const needsDeafRestore = currentMode === "deaf" && (selfDeaf === true || selfDeaf == null);

    if (needsMuteRestore || needsDeafRestore) {
        forceLocalMedia({
            muted: false,
            deafened: currentMode === "deaf" ? false : undefined
        });
    }
}

async function syncRemoteVoiceState(targetMode: FakeMuteMode) {
    if (syncInFlight) return;
    const remote = currentRemoteState();
    if (!remote.channelId) return;

    syncInFlight = true;
    try {
        if (targetMode === "off") {
            if (remote.selfDeaf) {
                await VoiceActions.toggleSelfDeaf?.();
            } else if (remote.selfMute) {
                await VoiceActions.toggleSelfMute?.();
            }
            return;
        }

        if (targetMode === "mute") {
            if (remote.selfDeaf) {
                await VoiceActions.toggleSelfDeaf?.();
                await new Promise(r => setTimeout(r, 150));
            }
            const after = currentRemoteState();
            if (!after.selfMute) {
                await VoiceActions.toggleSelfMute?.();
            }
            scheduleRestoreBurst();
            return;
        }

        if (targetMode === "deaf") {
            if (!remote.selfDeaf) {
                await VoiceActions.toggleSelfDeaf?.();
            }
            scheduleRestoreBurst();
        }
    } catch (err) {
        logger.warn("Konnte Voice-Status nicht umschalten:", err);
    } finally {
        syncInFlight = false;
    }
}

function setFakeMode(next: FakeMuteMode, notifyToast = true) {
    currentMode = next;
    notifyListeners();
    installRtcTracker();
    void syncRemoteVoiceState(next);

    if (notifyToast) {
        showToast({ text: getModeLabel(next) });
    }
}

function cycleFakeMode() {
    const next: FakeMuteMode = currentMode === "off"
        ? "mute"
        : currentMode === "mute"
            ? "deaf"
            : "off";
    setFakeMode(next, true);
}

function FakeMuteIcon(props: SVGProps<SVGSVGElement> & { mode?: FakeMuteMode; }) {
    const mode = props.mode ?? currentMode;
    const width = props.width ?? 18;
    const height = props.height ?? 18;

    if (mode === "deaf") {
        return (
            <svg width={width} height={height} viewBox="0 0 24 24" fill="none">
                <path
                    fill="#f23f42"
                    d="M12 2.5A9.5 9.5 0 0 0 2.5 12v4.75A3.25 3.25 0 0 0 5.75 20h1.5A1.75 1.75 0 0 0 9 18.25v-4.5A1.75 1.75 0 0 0 7.25 12H4.5A7.5 7.5 0 0 1 17.1 6.5l1.42-1.42A9.46 9.46 0 0 0 12 2.5ZM19.5 12h-2.75A1.75 1.75 0 0 0 15 13.75v4.5c0 .97.78 1.75 1.75 1.75h1.5a3.25 3.25 0 0 0 3.25-3.25V12c0-1.42-.31-2.77-.87-3.98l-1.56 1.56c.28.76.43 1.57.43 2.42Z"
                />
                <path
                    fill="#f23f42"
                    d="M3.7 20.3a1 1 0 0 1-1.4-1.4l18-18a1 1 0 1 1 1.4 1.4l-18 18Z"
                />
            </svg>
        );
    }

    if (mode === "mute") {
        return (
            <svg width={width} height={height} viewBox="0 0 24 24" fill="none">
                <path
                    fill="#f23f42"
                    d="M21.7 2.3a1 1 0 0 1 0 1.4l-4.23 4.23a.25.25 0 0 0-.07.18v3.13A5.52 5.52 0 0 1 12.1 16.8a5.4 5.4 0 0 1-2.55-.53.25.25 0 0 0-.29.04l-1.15 1.15a.25.25 0 0 0 .06.4c.88.43 1.85.7 2.83.8v2.34H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-2.34a7.5 7.5 0 0 0 6.4-7.42V7a1 1 0 1 0-2 0v4.24a5.5 5.5 0 0 1-.16 1.3l-1.4-1.4V6.82a5.4 5.4 0 0 0-.05-.75l5.51-5.51a1 1 0 0 1 1.4 0Z"
                />
                <path
                    fill="#f23f42"
                    d="M15.4 4.18A4 4 0 0 0 8 6.24v4.78a.25.25 0 0 0 .43.17l6.9-6.9a.25.25 0 0 0 .07-.11ZM6.6 12.82V11.24a1 1 0 1 0-2 0 7.46 7.46 0 0 0 1.24 4.12.25.25 0 0 0 .38.04l.38-.38a1 1 0 0 0 0-1.2v-1Z"
                />
                <path
                    fill="#f23f42"
                    d="M3.7 20.3a1 1 0 0 1-1.4-1.4l18-18a1 1 0 1 1 1.4 1.4l-18 18Z"
                />
            </svg>
        );
    }

    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none">
            <path
                fill="currentColor"
                d="M12 2a4 4 0 0 0-4 4v5a4 4 0 0 0 8 0V6a4 4 0 0 0-4-4ZM6.6 10.24a1 1 0 1 0-2 0A7.42 7.42 0 0 0 11 17.58V21H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-3.42a7.42 7.42 0 0 0 6.4-7.34 1 1 0 1 0-2 0 5.4 5.4 0 0 1-10.8 0Z"
            />
        </svg>
    );
}

function FakeMuteContextMenu() {
    return (
        <Menu.Menu
            navId="zencord-fakemute-menu"
            onClose={ContextMenuApi.closeContextMenu}
            aria-label="Fake Mute Modus"
        >
            <Menu.MenuRadioItem
                id="fakemute-off"
                group="fakemute-mode"
                label="Aus (Normal)"
                checked={currentMode === "off"}
                action={() => setFakeMode("off")}
            />
            <Menu.MenuRadioItem
                id="fakemute-mute"
                group="fakemute-mode"
                label="Fake Mute (als stumm angezeigt · kann reden)"
                checked={currentMode === "mute"}
                action={() => setFakeMode("mute")}
            />
            <Menu.MenuRadioItem
                id="fakemute-deaf"
                group="fakemute-mode"
                label="Fake Full Mute (Full Mute angezeigt · hört alles)"
                checked={currentMode === "deaf"}
                action={() => setFakeMode("deaf")}
            />
        </Menu.Menu>
    );
}

function FakeMuteHeaderButton() {
    const [mode, setMode] = useState<FakeMuteMode>(currentMode);

    useEffect(() => {
        const handler = (m: FakeMuteMode) => setMode(m);
        listeners.add(handler);
        return () => {
            listeners.delete(handler);
        };
    }, []);

    return (
        <HeaderBarButton
            icon={(props: any) => <FakeMuteIcon {...props} mode={mode} />}
            tooltip={`${getModeLabel(mode)} (Linksklick: Wechseln · Rechtsklick: Menü)`}
            selected={mode !== "off"}
            onClick={() => cycleFakeMode()}
            onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
                ContextMenuApi.openContextMenu(e, () => <FakeMuteContextMenu />);
            }}
        />
    );
}

export default definePlugin({
    name: "FakeMute",
    description: "Fügt oben in der Titelleiste ein Icon hinzu, mit dem du im Talk als stumm (kann reden) oder Full Mute (hört alles) angezeigt wirst.",
    searchTerms: ["FakeMute", "FakeDeafen", "Mute", "Deafen", "Stumm", "Full Mute", "Voice"],
    authors: [Devs.Qualcord],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,

    headerBarButton: {
        icon: FakeMuteIcon as ComponentType<any>,
        render: () => <FakeMuteHeaderButton />,
        priority: 16,
        location: "headerbar"
    },

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: Array<{ userId?: string; channelId?: string | null; }>; }) {
            if (currentMode === "off") return;
            const userId = UserStore.getCurrentUser?.()?.id;
            if (!userId) return;
            const own = voiceStates?.find(s => s?.userId === userId);
            if (!own?.channelId) return;
            scheduleRestoreBurst();
        },
        RTC_CONNECTION_STATE({ state }: { state?: string; }) {
            if (currentMode === "off") return;
            if (state === "RTC_CONNECTED" || state === "RTC_CONNECTING" || state === "AUTHENTICATING") {
                void syncRemoteVoiceState(currentMode);
            }
        }
    },

    start() {
        installRtcTracker();
        if (restoreTimer) clearInterval(restoreTimer);
        restoreTimer = setInterval(selfCheckLocalMedia, 2000);
    },

    stop() {
        if (restoreTimer) {
            clearInterval(restoreTimer);
            restoreTimer = undefined;
        }
        clearRestoreBurst();
        const wasActive = currentMode !== "off";
        currentMode = "off";
        notifyListeners();
        uninstallRtcTracker();
        if (wasActive) {
            void syncRemoteVoiceState("off");
        }
    }
});
