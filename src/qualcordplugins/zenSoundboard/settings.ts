/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    zenCordSync: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Gespielte Sounds im Voice-Call mit anderen ZenCord-Nutzern teilen und deren Sounds hören.",
    },
    syncServerUrl: {
        type: OptionType.STRING,
        default: "https://qualcord.quadled.de/flame",
        description: "Basis-URL des ZenCord-Servers für den Call-Soundboard-Sync.",
    },
    remoteVolume: {
        type: OptionType.SLIDER,
        default: 85,
        markers: [0, 25, 50, 75, 100],
        description: "Lautstärke für Sounds anderer ZenCord-Nutzer (%).",
    },
    sinkId: {
        type: OptionType.STRING,
        default: "none",
        description: "Ausgewähltes virtuelles Audio-Ausgabegerät (z. B. VB-Cable Input).",
    },
    micVolume: {
        type: OptionType.SLIDER,
        default: 100,
        markers: [0, 50, 100, 150, 200],
        description: "Lautstärke für das virtuelle Mikrofon-Kabel (%).",
    },
    monitorEnabled: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Eigene abgespielte Sounds selbst über Kopfhörer/Lautsprecher mithören.",
    },
    monitorVolume: {
        type: OptionType.SLIDER,
        default: 70,
        markers: [0, 25, 50, 75, 100],
        description: "Eigene Mithör-Lautstärke (%).",
    },
    allowOverlap: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Mehrere Sounds gleichzeitig übereinander abspielen statt vorherigen zu stoppen.",
    },
    webrtcMixer: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Sounds im WebRTC-Modus (Browser/Voice-Messages) direkt ins Mikrofon mischen.",
    },
});
