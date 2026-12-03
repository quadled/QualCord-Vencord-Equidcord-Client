/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { PluginNative } from "@utils/types";
import { SelectedChannelStore, UserStore } from "@webpack/common";

import { playSound, stopSoundsBySender } from "./audioEngine";
import { settings } from "./settings";
import type { SoundEntry } from "./types";

const Native = VencordNative?.pluginHelpers?.ZenSoundboard as PluginNative<typeof import("./native")> | undefined;

export interface RemoteSoundEvent {
    seq: number;
    ts: number;
    action: "play" | "stop";
    channelId: string;
    senderId: string;
    senderName: string;
    soundId: string;
    soundName: string;
    soundUrl: string;
    mimeType?: string;
    audioBase64?: string;
    volume?: number;
}

export type SyncState = "disabled" | "no_voice" | "connected" | "missing_endpoint" | "offline";

export interface SyncStatusSnapshot {
    state: SyncState;
    lastRemote?: { senderName: string; soundName: string; ts: number; };
}

const MAX_SHARED_CUSTOM_BYTES = 1_450_000;
const syncListeners = new Set<() => void>();

let running = false;
let timerId: number | null = null;
let inFlight = false;
let activeChannelId: string | null = null;
let lastSeq = 0;
let currentState: SyncState = "no_voice";
let lastRemoteEvent: SyncStatusSnapshot["lastRemote"];

function notify() {
    syncListeners.forEach(fn => {
        try { fn(); } catch { }
    });
}

function getBaseUrl(): string {
    const raw = (settings.store.syncServerUrl || "https://qualcord.quadled.de/flame").trim().replace(/\/+$/, "");
    return raw.replace(/^http:\/\/qualcord\.quadled\.de\b/i, "https://qualcord.quadled.de");
}

async function apiRequest(path: string, method: "GET" | "POST", bodyObj?: any) {
    const url = `${getBaseUrl()}${path}`;
    const body = bodyObj ? JSON.stringify(bodyObj) : undefined;

    if (Native && typeof Native.syncSoundboard === "function") {
        return Native.syncSoundboard(url, method, body);
    }

    const res = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body
    });
    const text = await res.text();
    try {
        return { ok: res.ok, status: res.status, data: JSON.parse(text) };
    } catch {
        return { ok: res.ok, status: res.status, data: null };
    }
}

function base64ToBlob(b64: string, mimeType: string): Blob {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType || "audio/mpeg" });
}

function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const res = String(reader.result || "");
            const idx = res.indexOf(",");
            resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(reader.error || new Error("Read failed"));
        reader.readAsDataURL(blob);
    });
}

async function handleIncomingEvent(ev: RemoteSoundEvent, myId: string) {
    if (!ev || ev.senderId === myId) return;

    if (ev.action === "stop") {
        stopSoundsBySender(ev.senderId);
        return;
    }

    const remoteVol = settings.store.remoteVolume;
    if (remoteVol <= 0) return;

    const scaledVolume = Math.max(0, Math.min(100, Math.round((remoteVol * (ev.volume ?? 100)) / 100)));
    if (scaledVolume <= 0) return;

    let blob: Blob | undefined;
    if (ev.audioBase64) {
        blob = base64ToBlob(ev.audioBase64, ev.mimeType || "audio/mpeg");
    }

    const entry: SoundEntry = {
        id: `remote:${ev.senderId}:${ev.soundId}`,
        name: ev.soundName || "Sound",
        url: ev.soundUrl || `remote:${ev.soundId}`,
        source: ev.soundUrl ? "myinstants" : "custom",
    };

    lastRemoteEvent = {
        senderName: ev.senderName || "ZenCord User",
        soundName: ev.soundName || "Sound",
        ts: Date.now()
    };
    notify();

    await playSound(entry, {
        sinkId: "none",
        micVolume: 0,
        monitorEnabled: true,
        monitorVolume: scaledVolume,
        allowOverlap: settings.store.allowOverlap,
        blob,
        senderId: ev.senderId
    }).catch(() => { });
}

async function pollOnce() {
    if (!running || inFlight) return;
    if (!settings.store.zenCordSync) {
        if (currentState !== "disabled") {
            currentState = "disabled";
            notify();
        }
        return scheduleNext(2500);
    }

    const channelId = SelectedChannelStore.getVoiceChannelId() ?? null;
    const myId = UserStore.getCurrentUser()?.id ?? "";

    if (!channelId || !myId) {
        activeChannelId = null;
        lastSeq = 0;
        if (currentState !== "no_voice") {
            currentState = "no_voice";
            notify();
        }
        return scheduleNext(1500);
    }

    if (activeChannelId !== channelId) {
        activeChannelId = channelId;
        lastSeq = 0;
    }

    inFlight = true;
    try {
        const res = await apiRequest(`/api/soundboard?channelId=${encodeURIComponent(channelId)}&after=${lastSeq}`, "GET");
        if (res.status === 404) {
            if (currentState !== "missing_endpoint") {
                currentState = "missing_endpoint";
                notify();
            }
            return scheduleNext(10000);
        }

        if (!res.ok || !res.data?.ok) {
            if (currentState !== "offline") {
                currentState = "offline";
                notify();
            }
            return scheduleNext(4000);
        }

        if (currentState !== "connected") {
            currentState = "connected";
            notify();
        }

        const serverSeq = Number(res.data.seq ?? 0);
        const events = Array.isArray(res.data.events) ? res.data.events as RemoteSoundEvent[] : [];

        for (const ev of events) {
            handleIncomingEvent(ev, myId);
            if (ev.seq > lastSeq) lastSeq = ev.seq;
        }
        if (serverSeq > lastSeq) lastSeq = serverSeq;

        return scheduleNext(750);
    } catch {
        if (currentState !== "offline") {
            currentState = "offline";
            notify();
        }
        return scheduleNext(4000);
    } finally {
        inFlight = false;
    }
}

function scheduleNext(ms: number) {
    if (!running) return;
    if (timerId !== null) window.clearTimeout(timerId);
    timerId = window.setTimeout(() => { void pollOnce(); }, ms);
}

export async function broadcastSoundPlay(entry: SoundEntry, customBlob?: Blob): Promise<void> {
    if (!settings.store.zenCordSync) return;
    const channelId = SelectedChannelStore.getVoiceChannelId();
    const user = UserStore.getCurrentUser();
    if (!channelId || !user?.id) return;

    let audioBase64 = "";
    let mimeType = "";

    if (entry.source === "custom") {
        if (!customBlob || customBlob.size > MAX_SHARED_CUSTOM_BYTES) return;
        audioBase64 = await blobToBase64(customBlob);
        mimeType = customBlob.type || "audio/mpeg";
    }

    const res = await apiRequest("/api/soundboard", "POST", {
        action: "play",
        channelId,
        senderId: user.id,
        senderName: user.globalName || user.username,
        soundId: entry.id,
        soundName: entry.name,
        soundUrl: entry.source === "custom" ? "" : entry.url,
        mimeType,
        audioBase64,
        volume: Math.min(150, settings.store.micVolume)
    });

    if (res.ok && res.data?.seq && Number(res.data.seq) > lastSeq) {
        lastSeq = Number(res.data.seq);
    }
}

export async function broadcastSoundStop(): Promise<void> {
    if (!settings.store.zenCordSync) return;
    const channelId = SelectedChannelStore.getVoiceChannelId();
    const user = UserStore.getCurrentUser();
    if (!channelId || !user?.id) return;

    await apiRequest("/api/soundboard", "POST", {
        action: "stop",
        channelId,
        senderId: user.id,
        senderName: user.globalName || user.username,
        soundId: "",
        soundName: "",
        soundUrl: ""
    }).catch(() => { });
}

export function getSyncStatus(): SyncStatusSnapshot {
    return {
        state: currentState,
        lastRemote: lastRemoteEvent
    };
}

export function subscribeSyncStatus(fn: () => void): () => void {
    syncListeners.add(fn);
    return () => syncListeners.delete(fn);
}

export function startSyncService(): void {
    if (running) return;
    running = true;
    void pollOnce();
}

export function stopSyncService(): void {
    running = false;
    if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
    }
    activeChannelId = null;
    lastSeq = 0;
}
