/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

import type { SoundEntry, StoredCustomSound } from "./types";

const store = DataStore.createStore("ZenSoundboard", "library");
const FAVORITES_KEY = "favorites_v1";
const CUSTOM_KEY = "custom_sounds_v1";

export async function getFavorites(): Promise<SoundEntry[]> {
    return (await DataStore.get<SoundEntry[]>(FAVORITES_KEY, store)) ?? [];
}

export async function setFavorites(items: SoundEntry[]): Promise<void> {
    await DataStore.set(FAVORITES_KEY, items, store);
}

export async function getCustomSounds(): Promise<StoredCustomSound[]> {
    return (await DataStore.get<StoredCustomSound[]>(CUSTOM_KEY, store)) ?? [];
}

export async function setCustomSounds(items: StoredCustomSound[]): Promise<void> {
    await DataStore.set(CUSTOM_KEY, items, store);
}
