/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType } from "@api/Commands";
import { HeaderBarButton } from "@api/HeaderBar";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { React, createRoot, useEffect, useState } from "@webpack/common";
import type { ComponentType, SVGProps } from "react";

import { destroyAudioEngine, installWebRtcMicMixer } from "./audioEngine";
import { settings } from "./settings";
import managedStyle from "./styles.css?managed";
import { startSyncService, stopSyncService } from "./syncService";
import { ZenSoundboardPanel } from "./ZenSoundboardPanel";

const ROOT_ID = "zencord-soundboard-root";
const toggleListeners = new Set<() => void>();

export function toggleZenSoundboard() {
    toggleListeners.forEach(fn => fn());
}

export function ZenSoundboardIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg
            width={props.width ?? 18}
            height={props.height ?? 18}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            {...props}
        >
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
    );
}

function SoundboardRoot() {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        const handler = () => setOpen(v => !v);
        toggleListeners.add(handler);
        return () => { toggleListeners.delete(handler); };
    }, []);

    if (!open) return null;
    return <ZenSoundboardPanel onClose={() => setOpen(false)} />;
}

let rootContainer: HTMLDivElement | null = null;
let unmountRoot: (() => void) | null = null;

function mountRoot() {
    if (rootContainer) return;
    rootContainer = document.createElement("div");
    rootContainer.id = ROOT_ID;
    document.body.appendChild(rootContainer);

    const root = createRoot(rootContainer);
    root.render(<SoundboardRoot />);
    unmountRoot = () => root.unmount();
}

export default definePlugin({
    name: "ZenSoundboard",
    description: "Eigenes ZenCord Soundboard mit MyInstants-API, Discord-Sounds, lokalen Audio-Dateien, WebRTC-Mikro-Mixer und Virtual-Cable-Ausgabe (setSinkId).",
    searchTerms: ["Soundboard", "MyInstants", "Audio", "Mikrofon", "ZenSoundboard"],
    tags: ["Voice", "Utility", "Customisation"],
    authors: [Devs.Qualcord],
    dependencies: ["HeaderBarAPI", "CommandsAPI"],
    enabledByDefault: true,
    settings,
    managedStyle,

    headerBarButton: {
        icon: ZenSoundboardIcon as ComponentType<any>,
        render: () => (
            <HeaderBarButton
                icon={ZenSoundboardIcon as ComponentType<any>}
                tooltip="ZenCord Soundboard"
                onClick={toggleZenSoundboard}
            />
        ),
        priority: 16,
        location: "headerbar"
    },

    commands: [
        {
            name: "soundboard",
            description: "ZenCord Soundboard (MyInstants & eigene Sounds) öffnen oder schließen",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute: toggleZenSoundboard
        }
    ],

    start() {
        mountRoot();
        startSyncService();
        if (settings.store.webrtcMixer) {
            installWebRtcMicMixer();
        }
    },

    stop() {
        stopSyncService();
        destroyAudioEngine();
        unmountRoot?.();
        unmountRoot = null;
        rootContainer?.remove();
        rootContainer = null;
    }
});
