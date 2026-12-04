/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { HeaderBarButton } from "@api/HeaderBar";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { findStoreLazy } from "@webpack";
import {
    ChannelStore,
    ContextMenuApi,
    FluxDispatcher,
    MediaEngineStore,
    Menu,
    React,
    SelectedChannelStore,
    showToast,
    useEffect,
    useState
} from "@webpack/common";
import type { ComponentType, MouseEvent, SVGProps } from "react";

type FakeMuteMode = "off" | "mute" | "deaf";

const logger = new Logger("FakeMute", "#e4e4e7");
const GatewayConnectionStore = findStoreLazy("GatewayConnectionStore") as { getSocket?: () => any; };

let currentMode: FakeMuteMode = "off";
const listeners = new Set<(mode: FakeMuteMode) => void>();

let patchedProto: any = null;
let originalSend: ((...args: any[]) => any) | null = null;
let originalVoiceStateUpdate: ((...args: any[]) => any) | null = null;
let lastVoiceArgs: Record<string, any> | null = null;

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
            return "Fake Full Mute (als taub/stumm angezeigt · hört alles)";
        default:
            return "Fake Mute: Aus (Normal)";
    }
}

function pushCurrentVoiceState() {
    try {
        const socket = GatewayConnectionStore?.getSocket?.();
        if (!socket || typeof socket.voiceStateUpdate !== "function") return;

        const voiceChannelId = SelectedChannelStore.getVoiceChannelId?.();
        if (!voiceChannelId) return;

        const channel = ChannelStore.getChannel?.(voiceChannelId);
        const payload = {
            ...(lastVoiceArgs ?? {}),
            guildId: channel?.guild_id ?? lastVoiceArgs?.guildId ?? null,
            channelId: voiceChannelId,
            selfMute: MediaEngineStore.isSelfMute?.() ?? false,
            selfDeaf: MediaEngineStore.isSelfDeaf?.() ?? false,
            selfVideo: MediaEngineStore.isVideoEnabled?.() ?? false
        };

        socket.voiceStateUpdate(payload);
    } catch (err) {
        logger.warn("Konnte Voice-Status nicht live aktualisieren:", err);
    }
}

function setFakeMode(next: FakeMuteMode, notifyToast = true) {
    currentMode = next;
    notifyListeners();
    pushCurrentVoiceState();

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

function ensureSocketPatched() {
    try {
        const socket = GatewayConnectionStore?.getSocket?.();
        if (!socket) return;

        const proto = Object.getPrototypeOf(socket);
        if (!proto || patchedProto === proto) return;

        if (typeof proto.send === "function") {
            originalSend = proto.send;
            proto.send = function (op: number, data: any, ...rest: any[]) {
                if (op === 4 && data && typeof data === "object" && "self_mute" in data && currentMode !== "off") {
                    const modified = {
                        ...data,
                        self_mute: true,
                        self_deaf: currentMode === "deaf"
                    };
                    return originalSend!.call(this, op, modified, ...rest);
                }
                return originalSend!.call(this, op, data, ...rest);
            };
        }

        if (typeof proto.voiceStateUpdate === "function") {
            originalVoiceStateUpdate = proto.voiceStateUpdate;
            proto.voiceStateUpdate = function (args: Record<string, any>, ...rest: any[]) {
                if (args && typeof args === "object") {
                    lastVoiceArgs = { ...args };
                }
                return originalVoiceStateUpdate!.call(this, args, ...rest);
            };
        }

        patchedProto = proto;
        logger.info("GatewaySocket erfolgreich für FakeMute gepatcht.");
    } catch (err) {
        logger.warn("Fehler beim Patchen des GatewaySockets:", err);
    }
}

function unpatchSocket() {
    if (!patchedProto) return;
    try {
        if (originalSend) patchedProto.send = originalSend;
        if (originalVoiceStateUpdate) patchedProto.voiceStateUpdate = originalVoiceStateUpdate;
    } catch (err) {
        logger.warn("Fehler beim Entfernen des GatewaySocket-Patches:", err);
    } finally {
        patchedProto = null;
        originalSend = null;
        originalVoiceStateUpdate = null;
    }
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
            onClick={() => {
                ensureSocketPatched();
                cycleFakeMode();
            }}
            onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
                ensureSocketPatched();
                ContextMenuApi.openContextMenu(e, () => <FakeMuteContextMenu />);
            }}
        />
    );
}

const onConnectionOrVoice = () => {
    ensureSocketPatched();
};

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

    start() {
        ensureSocketPatched();
        FluxDispatcher.subscribe("CONNECTION_OPEN", onConnectionOrVoice);
        FluxDispatcher.subscribe("VOICE_STATE_UPDATES", onConnectionOrVoice);
    },

    stop() {
        FluxDispatcher.unsubscribe("CONNECTION_OPEN", onConnectionOrVoice);
        FluxDispatcher.unsubscribe("VOICE_STATE_UPDATES", onConnectionOrVoice);
        const wasActive = currentMode !== "off";
        currentMode = "off";
        notifyListeners();
        unpatchSocket();
        if (wasActive) {
            pushCurrentVoiceState();
        }
    }
});
