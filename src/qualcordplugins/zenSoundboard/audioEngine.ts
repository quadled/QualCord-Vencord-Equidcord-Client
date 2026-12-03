/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { PluginNative } from "@utils/types";

import type { AudioOutputDevice, SoundEntry } from "./types";

const Native = VencordNative?.pluginHelpers?.ZenSoundboard as PluginNative<typeof import("./native")> | undefined;

type SinkAudioElement = HTMLAudioElement & {
    setSinkId?: (sinkId: string) => Promise<void>;
};

export interface PlaybackOptions {
    sinkId: string;
    micVolume: number;      // 0..200 (%)
    monitorEnabled: boolean;
    monitorVolume: number;  // 0..100 (%)
    allowOverlap: boolean;
    blob?: Blob;
    senderId?: string;
}

interface ActiveTrack {
    id: string;
    senderId?: string;
    stop: () => void;
}

interface MicMixChannel {
    ctx: AudioContext;
    dest: MediaStreamAudioDestinationNode;
    soundGain: GainNode;
    stream: MediaStream;
}

const VIRTUAL_DEVICE_RE = /\b(cable|vb-audio|voicemeeter|virtual|vac|blackhole|scream|sonar|loopback)\b/i;

const bufferCache = new Map<string, AudioBuffer>();
const rawBytesCache = new Map<string, { mimeType: string; bytes: Uint8Array; }>();
const activeTracks = new Set<ActiveTrack>();
const listeners = new Set<() => void>();

let sharedCtx: AudioContext | null = null;
let cableDest: MediaStreamAudioDestinationNode | null = null;
let cableAudioEl: SinkAudioElement | null = null;
let currentSinkId = "";

let origGetUserMedia: typeof navigator.mediaDevices.getUserMedia | null = null;
const micMixChannels = new Set<MicMixChannel>();

function notify() {
    listeners.forEach(fn => {
        try { fn(); } catch { }
    });
}

function getSharedContext(): AudioContext {
    if (!sharedCtx || sharedCtx.state === "closed") {
        sharedCtx = new AudioContext();
    }
    if (sharedCtx.state === "suspended") {
        sharedCtx.resume().catch(() => { });
    }
    return sharedCtx;
}

async function ensureCableOutput(sinkId: string): Promise<MediaStreamAudioDestinationNode | null> {
    if (!sinkId || sinkId === "none" || sinkId === "default") return null;

    const ctx = getSharedContext();
    if (!cableDest || cableDest.context !== ctx) {
        cableDest = ctx.createMediaStreamDestination();
    }

    if (!cableAudioEl) {
        const el = document.createElement("audio") as SinkAudioElement;
        el.autoplay = true;
        el.srcObject = cableDest.stream;
        cableAudioEl = el;
    } else if (cableAudioEl.srcObject !== cableDest.stream) {
        cableAudioEl.srcObject = cableDest.stream;
    }

    if (currentSinkId !== sinkId && typeof cableAudioEl.setSinkId === "function") {
        await cableAudioEl.setSinkId(sinkId);
        currentSinkId = sinkId;
    }

    if (cableAudioEl.paused) {
        await cableAudioEl.play().catch(() => { });
    }

    return cableDest;
}

async function fetchSoundBytes(url: string, localBlob?: Blob): Promise<{ mimeType: string; bytes: Uint8Array; }> {
    if (localBlob) {
        const ab = await localBlob.arrayBuffer();
        return { mimeType: localBlob.type || "audio/mpeg", bytes: new Uint8Array(ab) };
    }

    const cached = rawBytesCache.get(url);
    if (cached) return cached;

    if (Native && typeof Native.fetchAudioBytes === "function") {
        const res = await Native.fetchAudioBytes(url);
        if (res.ok && res.bytes) {
            const entry = { mimeType: res.mimeType || "audio/mpeg", bytes: new Uint8Array(res.bytes) };
            rawBytesCache.set(url, entry);
            return entry;
        }
        throw new Error(res.error || "Audio konnte nicht geladen werden");
    }

    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const ab = await resp.arrayBuffer();
    const entry = {
        mimeType: resp.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg",
        bytes: new Uint8Array(ab)
    };
    rawBytesCache.set(url, entry);
    return entry;
}

async function decodeSound(sound: SoundEntry, localBlob?: Blob): Promise<AudioBuffer> {
    const cacheKey = sound.url || sound.id;
    const cachedBuf = bufferCache.get(cacheKey);
    if (cachedBuf) return cachedBuf;

    const { bytes } = await fetchSoundBytes(sound.url, localBlob);
    const copy = new Uint8Array(bytes).buffer;
    const decoded = await getSharedContext().decodeAudioData(copy);
    bufferCache.set(cacheKey, decoded);
    return decoded;
}

function playToMicMixChannels(buffer: AudioBuffer, micVolumePct: number): Array<() => void> {
    const stoppers: Array<() => void> = [];
    const gainValue = Math.max(0, Math.min(2, micVolumePct / 100));

    for (const ch of micMixChannels) {
        if (ch.ctx.state === "closed") {
            micMixChannels.delete(ch);
            continue;
        }
        try {
            if (ch.ctx.state === "suspended") ch.ctx.resume().catch(() => { });
            const cloned = ch.ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
            for (let i = 0; i < buffer.numberOfChannels; i++) {
                cloned.copyToChannel(buffer.getChannelData(i), i);
            }
            const src = ch.ctx.createBufferSource();
            src.buffer = cloned;
            const g = ch.ctx.createGain();
            g.gain.value = gainValue;
            src.connect(g);
            g.connect(ch.soundGain);
            src.start();
            stoppers.push(() => {
                try { src.stop(); } catch { }
                try { src.disconnect(); g.disconnect(); } catch { }
            });
        } catch { }
    }
    return stoppers;
}

export async function playSound(sound: SoundEntry, opts: PlaybackOptions): Promise<void> {
    if (!opts.allowOverlap) {
        if (opts.senderId) {
            stopSoundsBySender(opts.senderId);
        } else {
            stopSoundsBySender(undefined);
        }
    }

    const buffer = await decodeSound(sound, opts.blob);
    const ctx = getSharedContext();

    const useCable = Boolean(opts.sinkId && opts.sinkId !== "none" && opts.sinkId !== "default");
    const dest = useCable ? await ensureCableOutput(opts.sinkId).catch(() => null) : null;

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const nodesToClean: AudioNode[] = [src];
    const baseVol = sound.baseVolume ?? 1;

    if (dest && opts.micVolume > 0) {
        const micGain = ctx.createGain();
        micGain.gain.value = Math.max(0, Math.min(2, (opts.micVolume / 100) * baseVol));
        src.connect(micGain);
        micGain.connect(dest);
        nodesToClean.push(micGain);
    }

    if (opts.monitorEnabled && opts.monitorVolume > 0) {
        const monGain = ctx.createGain();
        monGain.gain.value = Math.max(0, Math.min(1, (opts.monitorVolume / 100) * baseVol));
        src.connect(monGain);
        monGain.connect(ctx.destination);
        nodesToClean.push(monGain);
    }

    const extraStoppers = opts.senderId ? [] : playToMicMixChannels(buffer, opts.micVolume);

    let finished = false;
    const track: ActiveTrack = {
        id: sound.id,
        senderId: opts.senderId,
        stop: () => {
            if (finished) return;
            finished = true;
            try { src.stop(); } catch { }
            nodesToClean.forEach(n => { try { n.disconnect(); } catch { } });
            extraStoppers.forEach(fn => fn());
            activeTracks.delete(track);
            notify();
        }
    };

    src.onended = () => track.stop();
    activeTracks.add(track);
    notify();
    src.start();
}

export function stopSound(id: string): void {
    for (const track of [...activeTracks]) {
        if (track.id === id) track.stop();
    }
}

export function stopSoundsBySender(senderId: string | undefined): void {
    for (const track of [...activeTracks]) {
        if (track.senderId === senderId) track.stop();
    }
}

export function stopAllSounds(): void {
    for (const track of [...activeTracks]) {
        track.stop();
    }
}

export function getPlayingSoundIds(): Set<string> {
    return new Set([...activeTracks].map(t => t.id));
}

export function subscribePlayback(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export async function listAudioOutputs(): Promise<AudioOutputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    const out: AudioOutputDevice[] = [];
    for (const d of devices) {
        if (d.kind !== "audiooutput") continue;
        if (d.deviceId === "communications") continue;
        const label = d.label || (d.deviceId === "default" ? "Standard-Ausgabegerät" : `Ausgabe (${d.deviceId.slice(0, 8)})`);
        out.push({
            deviceId: d.deviceId,
            label,
            isVirtual: VIRTUAL_DEVICE_RE.test(label)
        });
    }
    return out;
}

export function installWebRtcMicMixer(): void {
    if (origGetUserMedia || !navigator.mediaDevices?.getUserMedia) return;
    origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

    navigator.mediaDevices.getUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
        const rawStream = await origGetUserMedia!(constraints);
        if (!constraints?.audio || rawStream.getAudioTracks().length === 0) {
            return rawStream;
        }

        try {
            const ctx = new AudioContext();
            const dest = ctx.createMediaStreamDestination();
            const micSource = ctx.createMediaStreamSource(rawStream);
            const soundGain = ctx.createGain();
            soundGain.gain.value = 1;

            micSource.connect(dest);
            soundGain.connect(dest);

            const mixed = new MediaStream();
            dest.stream.getAudioTracks().forEach(t => mixed.addTrack(t));
            rawStream.getVideoTracks().forEach(t => mixed.addTrack(t));

            const channel: MicMixChannel = { ctx, dest, soundGain, stream: rawStream };
            micMixChannels.add(channel);

            rawStream.getAudioTracks().forEach(t => {
                t.addEventListener("ended", () => {
                    micMixChannels.delete(channel);
                    ctx.close().catch(() => { });
                }, { once: true });
            });

            return mixed;
        } catch {
            return rawStream;
        }
    };
}

export function uninstallWebRtcMicMixer(): void {
    if (origGetUserMedia && navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = origGetUserMedia;
        origGetUserMedia = null;
    }
    for (const ch of [...micMixChannels]) {
        try { ch.ctx.close(); } catch { }
        micMixChannels.delete(ch);
    }
}

export function destroyAudioEngine(): void {
    stopAllSounds();
    uninstallWebRtcMicMixer();
    if (cableAudioEl) {
        try {
            cableAudioEl.pause();
            cableAudioEl.srcObject = null;
        } catch { }
        cableAudioEl = null;
    }
    cableDest = null;
    currentSinkId = "";
    if (sharedCtx) {
        sharedCtx.close().catch(() => { });
        sharedCtx = null;
    }
}
