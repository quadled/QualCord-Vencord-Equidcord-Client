/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type SoundSource = "myinstants" | "discord" | "custom";

export interface SoundEntry {
    id: string;
    name: string;
    url: string;
    source: SoundSource;
    color?: string;
    emoji?: string;
    guildName?: string;
    baseVolume?: number;
}

export interface StoredCustomSound extends SoundEntry {
    source: "custom";
    blob?: Blob;
}

export interface AudioOutputDevice {
    deviceId: string;
    label: string;
    isVirtual: boolean;
}
