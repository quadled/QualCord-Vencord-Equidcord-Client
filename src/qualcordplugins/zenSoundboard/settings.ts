/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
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
        description: "Abgespielte Sounds selbst über Kopfhörer/Lautsprecher mithören.",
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
