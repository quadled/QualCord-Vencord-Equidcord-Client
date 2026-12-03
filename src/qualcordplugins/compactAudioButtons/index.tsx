/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { isPluginEnabled } from "@api/PluginManager";
import { settings as declutterSettings } from "@qualcordplugins/declutter";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

import managedStyle from "./styles.css?managed";

const shouldPatchAudioMenus = () => !(isPluginEnabled("Declutter") && declutterSettings.store.removeAudioMenus);

export default definePlugin({
    name: "CompactAudioButtons",
    description: "Führt Mute und Full Mute ohne Pfeil-Menüs direkt zu einem kompakten 2-Icon-Block zusammen (Rechtsklick öffnet weiterhin die Audio-Einstellungen).",
    tags: ["Appearance", "Voice", "Customisation"],
    authors: [Devs.Qualcord],
    enabledByDefault: true,
    managedStyle,

    patches: [
        {
            find: '"MicrophoneButton"',
            predicate: shouldPatchAudioMenus,
            replacement: [
                {
                    match: /(?<=#{intl::MUTE}\),)className:\i\.\i,/,
                    replace: 'className:"zc-compact-audio zc-compact-mic",',
                },
                {
                    match: /,\(0,\i\.jsxs?\)\(\i\.\i,\{.{0,600}#{intl::ACCOUNT_INPUT_OPTIONS}\)\}\)(?=\])/,
                    replace: "",
                },
            ],
        },
        {
            find: "#{intl::f+DDY/::raw},{outputDeviceName",
            predicate: shouldPatchAudioMenus,
            replacement: [
                {
                    match: /(?<=#{intl::DEAFEN}\),)className:\i\.\i,/,
                    replace: 'className:"zc-compact-audio zc-compact-deafen",',
                },
                {
                    match: /,\(0,\i\.jsxs?\)\(\i\.\i,\{.{0,650}#{intl::ACCOUNT_OUTPUT_OPTIONS}\)\}\)(?=\])/,
                    replace: "",
                },
            ],
        },
    ],
});
