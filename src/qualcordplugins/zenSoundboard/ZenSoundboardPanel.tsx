/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { PluginNative } from "@utils/types";
import { GuildStore, React, showToast, SoundboardStore, useEffect, useMemo, useRef, useState } from "@webpack/common";

import { ZENCORD_LOGO } from "../../qualcordLogo";
import {
    getPlayingSoundIds,
    installWebRtcMicMixer,
    listAudioOutputs,
    playSound,
    stopAllSounds,
    stopSound,
    subscribePlayback,
    uninstallWebRtcMicMixer
} from "./audioEngine";
import { settings } from "./settings";
import { getCustomSounds, getFavorites, setCustomSounds, setFavorites } from "./store";
import { broadcastSoundPlay, broadcastSoundStop, getSyncStatus, subscribeSyncStatus, type SyncStatusSnapshot } from "./syncService";
import type { AudioOutputDevice, SoundEntry, StoredCustomSound } from "./types";

const Native = VencordNative?.pluginHelpers?.ZenSoundboard as PluginNative<typeof import("./native")> | undefined;
const POS_KEY = "zencord_soundboard_pos_v1";

type TabId = "myinstants" | "discord" | "saved";

function normalizeColor(raw?: string | null): string {
    if (!raw) return "#7c8cff";
    const hex = raw.replace(/^#/, "").trim();
    return /^[0-9a-f]{3,8}$/i.test(hex) ? `#${hex}` : "#7c8cff";
}

function loadSavedPos(): { left: number; top: number; } | null {
    try {
        const raw = localStorage.getItem(POS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (typeof parsed?.left === "number" && typeof parsed?.top === "number") {
            return {
                left: Math.max(12, Math.min(parsed.left, window.innerWidth - 520)),
                top: Math.max(12, Math.min(parsed.top, window.innerHeight - 100))
            };
        }
    } catch { }
    return null;
}

export function ZenSoundboardPanel({ onClose }: { onClose: () => void; }) {
    const cfg = settings.use([
        "zenCordSync",
        "remoteVolume",
        "sinkId",
        "micVolume",
        "monitorEnabled",
        "monitorVolume",
        "allowOverlap",
        "webrtcMixer"
    ]);

    const [tab, setTab] = useState<TabId>("myinstants");
    const [search, setSearch] = useState("");
    const [showRouting, setShowRouting] = useState(true);
    const [devices, setDevices] = useState<AudioOutputDevice[]>([]);
    const [playingIds, setPlayingIds] = useState<Set<string>>(() => getPlayingSoundIds());
    const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => getSyncStatus());

    const [miItems, setMiItems] = useState<SoundEntry[]>([]);
    const [miPage, setMiPage] = useState(1);
    const [miHasNext, setMiHasNext] = useState(false);
    const [miLoading, setMiLoading] = useState(false);
    const [miError, setMiError] = useState<string | null>(null);

    const [favorites, setFavoritesState] = useState<SoundEntry[]>([]);
    const [customSounds, setCustomSoundsState] = useState<StoredCustomSound[]>([]);
    const [pos, setPos] = useState<{ left: number; top: number; } | null>(() => loadSavedPos());

    const winRef = useRef<HTMLDivElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const refreshDevices = async () => {
        const list = await listAudioOutputs();
        setDevices(list);
        if (cfg.sinkId === "none") {
            const firstVirtual = list.find(d => d.isVirtual);
            if (firstVirtual) settings.store.sinkId = firstVirtual.deviceId;
        }
    };

    useEffect(() => subscribePlayback(() => setPlayingIds(getPlayingSoundIds())), []);
    useEffect(() => subscribeSyncStatus(() => setSyncStatus(getSyncStatus())), []);

    useEffect(() => {
        refreshDevices().catch(() => { });
        getFavorites().then(setFavoritesState).catch(() => { });
        getCustomSounds().then(setCustomSoundsState).catch(() => { });
    }, []);

    useEffect(() => {
        if (cfg.webrtcMixer) installWebRtcMicMixer();
        else uninstallWebRtcMicMixer();
    }, [cfg.webrtcMixer]);

    const loadMyInstants = async (query: string, page: number, append: boolean) => {
        setMiLoading(true);
        setMiError(null);
        try {
            if (!Native || typeof Native.searchMyInstants !== "function") {
                setMiError("Native MyInstants-Helper ist nur in der ZenCord Desktop-App verfügbar.");
                setMiLoading(false);
                return;
            }
            const res = await Native.searchMyInstants(query, page);
            if (!res.ok) {
                setMiError(`MyInstants API Fehler: ${res.error || res.status}`);
                setMiLoading(false);
                return;
            }
            const mapped: SoundEntry[] = res.results.map(item => ({
                id: `mi:${item.slug || item.sound}`,
                name: item.name,
                url: item.sound,
                source: "myinstants",
                color: normalizeColor(item.color),
                guildName: item.tags || "MyInstants"
            }));
            setMiItems(prev => (append ? [...prev, ...mapped] : mapped));
            setMiHasNext(res.hasNext);
            setMiPage(page);
        } catch (e: any) {
            setMiError(e?.message ?? "Fehler beim Laden von MyInstants");
        } finally {
            setMiLoading(false);
        }
    };

    useEffect(() => {
        const timer = window.setTimeout(() => {
            loadMyInstants(search, 1, false);
        }, search ? 280 : 0);
        return () => window.clearTimeout(timer);
    }, [search]);

    const discordSounds = useMemo<SoundEntry[]>(() => {
        const out: SoundEntry[] = [];
        for (const [guildId, list] of SoundboardStore.getSounds?.() ?? []) {
            const guildName = guildId === "0" ? "Discord Standard" : (GuildStore.getGuild?.(guildId)?.name ?? "Server");
            for (const s of list ?? []) {
                if (!s?.soundId) continue;
                out.push({
                    id: `dc:${s.soundId}`,
                    name: s.name || "Sound",
                    url: `https://cdn.discordapp.com/soundboard-sounds/${s.soundId}`,
                    source: "discord",
                    emoji: s.emojiName || "🔊",
                    guildName,
                    baseVolume: typeof s.volume === "number" ? s.volume : 1
                });
            }
        }
        return out;
    }, []);

    const filteredDiscord = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return discordSounds;
        return discordSounds.filter(s =>
            s.name.toLowerCase().includes(q) || (s.guildName ?? "").toLowerCase().includes(q)
        );
    }, [discordSounds, search]);

    const savedCombined = useMemo(() => {
        const all: SoundEntry[] = [...customSounds, ...favorites];
        const q = search.trim().toLowerCase();
        if (!q) return all;
        return all.filter(s => s.name.toLowerCase().includes(q));
    }, [customSounds, favorites, search]);

    const favIds = useMemo(() => new Set(favorites.map(f => f.id)), [favorites]);

    const toggleFavorite = async (entry: SoundEntry) => {
        const exists = favIds.has(entry.id);
        const next = exists
            ? favorites.filter(f => f.id !== entry.id)
            : [{ ...entry }, ...favorites];
        setFavoritesState(next);
        await setFavorites(next);
    };

    const deleteCustomSound = async (id: string) => {
        const next = customSounds.filter(s => s.id !== id);
        setCustomSoundsState(next);
        await setCustomSounds(next);
        stopSound(id);
    };

    const handleUploadFiles = async (files: FileList | null) => {
        if (!files?.length) return;
        const additions: StoredCustomSound[] = [];
        for (const file of Array.from(files)) {
            if (!file.type.startsWith("audio/") && !/\.(mp3|wav|ogg|m4a|flac|webm)$/i.test(file.name)) continue;
            const cleanName = file.name.replace(/\.[^.]+$/, "");
            additions.push({
                id: `custom:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                name: cleanName,
                url: `custom:${cleanName}`,
                source: "custom",
                color: "#7c8cff",
                guildName: "Eigene Datei",
                blob: file
            });
        }
        if (!additions.length) {
            showToast({ text: "Bitte gültige Audio-Dateien (MP3, WAV, OGG) auswählen.", variant: "critical" });
            return;
        }
        const next = [...additions, ...customSounds];
        setCustomSoundsState(next);
        await setCustomSounds(next);
        showToast({ text: `${additions.length} eigene(r) Sound(s) hinzugefügt.`, variant: "success" });
    };

    const handlePlay = async (entry: SoundEntry) => {
        if (playingIds.has(entry.id)) {
            stopSound(entry.id);
            void broadcastSoundStop();
            return;
        }
        try {
            const customBlob = entry.source === "custom"
                ? customSounds.find(c => c.id === entry.id)?.blob
                : undefined;

            await playSound(entry, {
                sinkId: cfg.sinkId,
                micVolume: cfg.micVolume,
                monitorEnabled: cfg.monitorEnabled,
                monitorVolume: cfg.monitorVolume,
                allowOverlap: cfg.allowOverlap,
                blob: customBlob
            });

            void broadcastSoundPlay(entry, customBlob);
        } catch (e: any) {
            showToast({ text: `Abspielen fehlgeschlagen: ${e?.message ?? e}`, variant: "critical" });
        }
    };

    const handleDragMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
        if ((e.target as HTMLElement).closest("button")) return;
        const el = winRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const origLeft = rect.left;
        const origTop = rect.top;
        e.preventDefault();

        const onMove = (ev: MouseEvent) => {
            const left = Math.max(8, Math.min(origLeft + (ev.clientX - startX), window.innerWidth - el.offsetWidth - 8));
            const top = Math.max(8, Math.min(origTop + (ev.clientY - startY), window.innerHeight - 60));
            setPos({ left, top });
        };

        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            const finalRect = el.getBoundingClientRect();
            try {
                localStorage.setItem(POS_KEY, JSON.stringify({
                    left: Math.round(finalRect.left),
                    top: Math.round(finalRect.top)
                }));
            } catch { }
        };

        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    };

    const activeCable = devices.find(d => d.deviceId === cfg.sinkId && d.deviceId !== "none" && d.deviceId !== "default");

    const renderGrid = (items: SoundEntry[]) => {
        if (!items.length) {
            return <div className="zsb-empty">Keine Sounds gefunden.</div>;
        }

        return (
            <div className="zsb-grid">
                {items.map(item => {
                    const isPlaying = playingIds.has(item.id);
                    const isFav = favIds.has(item.id);
                    const dotColor = normalizeColor(item.color);

                    return (
                        <div
                            key={item.id}
                            className={`zsb-card${isPlaying ? " playing" : ""}`}
                            onClick={() => handlePlay(item)}
                            title={item.name}
                        >
                            <div
                                className="zsb-dot"
                                style={{
                                    background: `color-mix(in srgb, ${dotColor} 28%, rgba(255,255,255,0.06))`,
                                    border: `1px solid color-mix(in srgb, ${dotColor} 60%, transparent)`
                                }}
                            >
                                {isPlaying ? "■" : (item.emoji || "▶")}
                            </div>
                            <div className="zsb-card-info">
                                <div className="zsb-card-name">{item.name}</div>
                                <div className="zsb-card-sub">{item.guildName || item.source}</div>
                            </div>
                            <div className="zsb-card-actions" onClick={e => e.stopPropagation()}>
                                {item.source === "custom" ? (
                                    <button
                                        type="button"
                                        className="zsb-mini-btn del"
                                        title="Löschen"
                                        onClick={() => deleteCustomSound(item.id)}
                                    >
                                        🗑
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className={`zsb-mini-btn${isFav ? " fav" : ""}`}
                                        title={isFav ? "Aus Favoriten entfernen" : "Zu Favoriten"}
                                        onClick={() => toggleFavorite(item)}
                                    >
                                        {isFav ? "★" : "☆"}
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div
            ref={winRef}
            className="zsb-window"
            style={pos ? { left: `${pos.left}px`, top: `${pos.top}px`, right: "auto" } : undefined}
        >
            <div className="zsb-header" onMouseDown={handleDragMouseDown}>
                <div className="zsb-brand">
                    <img className="zsb-brand-logo" src={ZENCORD_LOGO} alt="ZenCord" />
                    <div className="zsb-title-col">
                        <div className="zsb-title-row">
                            <span>ZenSoundboard</span>
                            <span className={`zsb-badge${syncStatus.state === "connected" || activeCable ? " cable" : ""}`}>
                                {syncStatus.state === "connected"
                                    ? "ZenCord-Sync live"
                                    : activeCable
                                        ? "Kabel aktiv"
                                        : syncStatus.state === "missing_endpoint"
                                            ? "Server-Update nötig"
                                            : "Bereit"}
                            </span>
                        </div>
                        <span className="zsb-subtitle">ZenCord Call-Soundboard · MyInstants &amp; eigene Sounds</span>
                    </div>
                </div>
                <div className="zsb-controls">
                    <button
                        type="button"
                        className="zsb-icon-btn stop"
                        onClick={() => {
                            stopAllSounds();
                            void broadcastSoundStop();
                        }}
                        title="Alle laufenden Sounds stoppen"
                    >
                        ■ Stopp
                    </button>
                    <button
                        type="button"
                        className={`zsb-icon-btn${showRouting ? " active" : ""}`}
                        onClick={() => setShowRouting(v => !v)}
                        title="Audio-Routing & Lautstärke"
                    >
                        ⚙
                    </button>
                    <button
                        type="button"
                        className="zsb-icon-btn"
                        onClick={onClose}
                        title="Schließen"
                    >
                        ✕
                    </button>
                </div>
            </div>

            <div className="zsb-body">
                {showRouting && (
                    <div className="zsb-routing">
                        <div className="zsb-routing-row">
                            <select
                                className="zsb-select"
                                value={cfg.sinkId}
                                onChange={e => { settings.store.sinkId = e.target.value; }}
                                title="Virtuelles Audio-Kabel / Mikro-Ausgang wählen"
                            >
                                <option value="none">Kein zweites Mikro-Kabel (nur Mithören / WebRTC)</option>
                                {devices.map(d => (
                                    <option key={d.deviceId} value={d.deviceId}>
                                        {d.isVirtual ? `[Virtuell] ${d.label}` : d.label}
                                    </option>
                                ))}
                            </select>
                            <button
                                type="button"
                                className="zsb-icon-btn"
                                onClick={refreshDevices}
                                title="Audiogeräte neu laden"
                            >
                                ↻
                            </button>
                        </div>

                        <div className="zsb-sliders">
                            <div className="zsb-slider-box">
                                <div className="zsb-slider-head">
                                    <span>ZenCord-User Lautstärke</span>
                                    <span>{cfg.remoteVolume}%</span>
                                </div>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    step={5}
                                    className="zsb-range"
                                    disabled={!cfg.zenCordSync}
                                    value={cfg.remoteVolume}
                                    onChange={e => { settings.store.remoteVolume = Number(e.target.value); }}
                                />
                            </div>
                            <div className="zsb-slider-box">
                                <div className="zsb-slider-head">
                                    <span>Selbst mithören</span>
                                    <span>{cfg.monitorEnabled ? `${cfg.monitorVolume}%` : "Aus"}</span>
                                </div>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    step={5}
                                    className="zsb-range"
                                    disabled={!cfg.monitorEnabled}
                                    value={cfg.monitorVolume}
                                    onChange={e => { settings.store.monitorVolume = Number(e.target.value); }}
                                />
                            </div>
                        </div>

                        <div className="zsb-routing-toggles">
                            <label className="zsb-check-label">
                                <input
                                    type="checkbox"
                                    checked={cfg.zenCordSync}
                                    onChange={e => { settings.store.zenCordSync = e.target.checked; }}
                                />
                                ZenCord Call-Sync
                            </label>
                            <label className="zsb-check-label">
                                <input
                                    type="checkbox"
                                    checked={cfg.monitorEnabled}
                                    onChange={e => { settings.store.monitorEnabled = e.target.checked; }}
                                />
                                Selbst mithören
                            </label>
                            <label className="zsb-check-label">
                                <input
                                    type="checkbox"
                                    checked={cfg.allowOverlap}
                                    onChange={e => { settings.store.allowOverlap = e.target.checked; }}
                                />
                                Überlappen
                            </label>
                        </div>

                        {syncStatus.state === "missing_endpoint" && (
                            <div className="zsb-hint">
                                Bitte noch <strong>webspace/api/soundboard.php</strong> und <strong>.htaccess</strong> auf deinen Server (<strong>qualcord.quadled.de/flame</strong>) hochladen, damit ZenCord-User im Call alle Sounds live hören.
                            </div>
                        )}
                        {syncStatus.state === "connected" && syncStatus.lastRemote && (Date.now() - syncStatus.lastRemote.ts) < 8000 && (
                            <div className="zsb-hint" style={{ background: "rgba(87, 242, 135, 0.12)", borderColor: "rgba(87, 242, 135, 0.35)", color: "#a7f3d0" }}>
                                🔊 <strong>{syncStatus.lastRemote.senderName}</strong> spielt gerade: <strong>{syncStatus.lastRemote.soundName}</strong>
                            </div>
                        )}
                    </div>
                )}

                <div className="zsb-tabs">
                    <button
                        type="button"
                        className={`zsb-tab${tab === "myinstants" ? " active" : ""}`}
                        onClick={() => setTab("myinstants")}
                    >
                        MyInstants
                    </button>
                    <button
                        type="button"
                        className={`zsb-tab${tab === "discord" ? " active" : ""}`}
                        onClick={() => setTab("discord")}
                    >
                        Discord ({discordSounds.length})
                    </button>
                    <button
                        type="button"
                        className={`zsb-tab${tab === "saved" ? " active" : ""}`}
                        onClick={() => setTab("saved")}
                    >
                        Eigene &amp; ★ ({customSounds.length + favorites.length})
                    </button>
                </div>

                <div className="zsb-toolbar">
                    <input
                        type="text"
                        className="zsb-search"
                        placeholder={tab === "myinstants" ? "MyInstants durchsuchen (z. B. vine boom, bruh)..." : "Sounds filtern..."}
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                    {tab === "saved" && (
                        <>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="audio/*,.mp3,.wav,.ogg,.m4a"
                                multiple
                                style={{ display: "none" }}
                                onChange={e => {
                                    handleUploadFiles(e.target.files);
                                    e.target.value = "";
                                }}
                            />
                            <button
                                type="button"
                                className="zsb-upload-btn"
                                onClick={() => fileInputRef.current?.click()}
                            >
                                + MP3 / WAV
                            </button>
                        </>
                    )}
                </div>

                <div className="zsb-grid-scroll">
                    {tab === "myinstants" && (
                        <>
                            {miError && <div className="zsb-empty">{miError}</div>}
                            {!miError && miLoading && !miItems.length && (
                                <div className="zsb-empty">Lade Sounds von MyInstants...</div>
                            )}
                            {!miError && (!miLoading || miItems.length > 0) && renderGrid(miItems)}
                            {miHasNext && !miError && (
                                <button
                                    type="button"
                                    className="zsb-load-more"
                                    disabled={miLoading}
                                    onClick={() => loadMyInstants(search, miPage + 1, true)}
                                >
                                    {miLoading ? "Lädt..." : "Mehr Sounds laden"}
                                </button>
                            )}
                        </>
                    )}

                    {tab === "discord" && renderGrid(filteredDiscord)}
                    {tab === "saved" && renderGrid(savedCombined)}
                </div>
            </div>
        </div>
    );
}
