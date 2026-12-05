/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./QualcordUpdateModal.css";

import { DataStore } from "@api/index";
import { Modal, openModal, React, useEffect, useMemo, useState } from "@webpack/common";

import { QUALCORD_LOGO } from "../../qualcordLogo";
import { QUALCORD_BUILD, QUALCORD_VERSION } from "../../qualcordVersion";

const LAST_SEEN_KEY = "ZenCord_LastSeenChangelogVersion";
const GITHUB_REPO = "quadled/ZenCord";
const DISCORD_INVITE = "https://discord.gg/Pk3dVqS5Hn";

interface CommitInfo {
    hash: string;
    fullHash: string;
    author: string;
    message: string;
    details?: string;
    date: string;
    url: string;
}

interface HighlightItem {
    id: string;
    icon: string;
    title: string;
    badge?: { text: string; bg: string; color: string; };
    accent: string;
    description: () => React.ReactNode;
}

const HIGHLIGHTS: HighlightItem[] = [
    {
        id: "zencord-v210",
        icon: "◈",
        title: "ZenCord v2.1.0 · FakeMute & ZenCord-Pfade",
        badge: { text: "v2.1.0", bg: "#ffffff", color: "#09090b" },
        accent: "#ffffff",
        description: () => "Neues FakeMute-Icon in der Titelleiste (Fake Mute zum Weiterreden & Fake Full Mute zum Weiterhören), umgestellte ZenCord-Ordnerstruktur (%APPDATA%\\ZenCord & %LOCALAPPDATA%\\ZenCord) sowie Grau-Weiß-Design in Einstellungen, Update-Log & Titelleiste."
    },
    {
        id: "questify",
        icon: "◎",
        title: "Questify v5.0.0 (ehem. QualQuester)",
        badge: { text: "FIX", bg: "rgba(255, 255, 255, 0.14)", color: "#ffffff" },
        accent: "#d4d4d8",
        description: () => (
            <>
                Über das Quest-Icon oben oder per <code>/questify</code> öffnest du das Glassmorphism-UI mit Quest-Abruf, Suche &amp; Filtern, fixiertem Aktivitäts-Log und <code>—</code>-Minimierleiste.
            </>
        )
    },
    {
        id: "compact-audio",
        icon: "◉",
        title: "CompactAudioButtons & Call-Leiste",
        badge: { text: "NEU", bg: "rgba(255, 255, 255, 0.14)", color: "#ffffff" },
        accent: "#a1a1aa",
        description: () => "Mute (1× Klick) und Full Mute (Doppelklick) in einem Audio-Icon mit reinem Hover-Menü ohne Tooltip; Kamera, Screen Share, Aktivitäten & Soundboard im Call oben als Hover-Icon gebündelt."
    },
    {
        id: "dm-call-timer-flames",
        icon: "◷",
        title: "DMCallTimer & ChatFlames HTTPS-Sync",
        accent: "#71717a",
        description: () => "Zeigt die aktive Call-Dauer direkt im DM-Header neben dem Gesprächsnamen an und synchronisiert bestehende ChatFlames zuverlässig per HTTPS über qualcord.quadled.de/flame."
    }
];

export function openQualcordUpdateModal() {
    openModal(modalProps => <QualcordUpdateModal {...modalProps} />);
}

/**
 * Checks on startup whether the running version is newer than the last seen version.
 * If so, displays the "What's New" modal once and records the version as seen.
 */
export async function checkAndShowQualcordUpdateModal() {
    try {
        let lastSeen: string | null = null;
        try {
            lastSeen = (await DataStore.get(LAST_SEEN_KEY)) || localStorage.getItem(LAST_SEEN_KEY);
        } catch {}

        // If the user has never seen this version's update screen
        if (lastSeen !== QUALCORD_VERSION) {
            // Save immediately so subsequent reloads in the same session don't double-trigger
            try {
                await DataStore.set(LAST_SEEN_KEY, QUALCORD_VERSION);
                localStorage.setItem(LAST_SEEN_KEY, QUALCORD_VERSION);
            } catch {}

            // Delay modal popup slightly so Discord UI finishes mounting
            setTimeout(() => {
                openQualcordUpdateModal();
            }, 1400);
        }
    } catch (e) {
        console.warn("[ZenCord] Error during update screen check:", e);
    }
}

function QualcordUpdateModal(props: any) {
    const [activeTab, setActiveTab] = useState<"features" | "commits">("features");
    const [commits, setCommits] = useState<CommitInfo[]>([]);
    const [commitsLoading, setCommitsLoading] = useState(false);
    const [commitsError, setCommitsError] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");

    const loadCommits = (force = false) => {
        if (commitsLoading || (!force && commits.length > 0)) return;
        setCommitsLoading(true);
        setCommitsError(false);

        fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits?per_page=20`, {
            headers: {
                Accept: "application/vnd.github+json",
                "User-Agent": "ZenCordClient/2.0"
            }
        })
            .then(res => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then(data => {
                if (!Array.isArray(data)) throw new Error("Invalid response");
                const parsed: CommitInfo[] = data.map((c: any) => {
                    const lines = String(c.commit?.message || "Update").split("\n").map(l => l.trim()).filter(Boolean);
                    const fullHash = c.sha || "";
                    return {
                        hash: fullHash.slice(0, 7),
                        fullHash,
                        author: c.commit?.author?.name || c.author?.login || "ZenCord Dev",
                        message: lines[0] || "Update",
                        details: lines.slice(1).join(" · "),
                        date: c.commit?.author?.date
                            ? new Date(c.commit.author.date).toLocaleDateString("de-DE", {
                                day: "2-digit",
                                month: "2-digit",
                                year: "numeric"
                            })
                            : "",
                        url: c.html_url || `https://github.com/${GITHUB_REPO}/commit/${fullHash}`
                    };
                });
                setCommits(parsed);
            })
            .catch(() => setCommitsError(true))
            .finally(() => setCommitsLoading(false));
    };

    useEffect(() => {
        if (activeTab === "commits") {
            loadCommits();
        }
    }, [activeTab]);

    const filteredCommits = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return commits;
        return commits.filter(c =>
            c.message.toLowerCase().includes(q)
            || (c.details && c.details.toLowerCase().includes(q))
            || c.author.toLowerCase().includes(q)
            || c.hash.toLowerCase().includes(q)
        );
    }, [commits, searchQuery]);

    return (
        <Modal
            {...props}
            size="md"
            title={
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <img
                        src={QUALCORD_LOGO}
                        alt="ZenCord"
                        width={36}
                        height={36}
                        style={{
                            borderRadius: "9px",
                            boxShadow: "0 0 14px rgba(255, 255, 255, 0.25)",
                            flexShrink: 0
                        }}
                    />
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: "16px", color: "#ffffff", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span>ZenCord Update-Log</span>
                            <span
                                style={{
                                    background: "#ffffff",
                                    color: "#09090b",
                                    padding: "2px 9px",
                                    borderRadius: "999px",
                                    fontSize: "11px",
                                    fontWeight: 800,
                                    letterSpacing: "0.2px"
                                }}
                            >
                                v{QUALCORD_VERSION} · Build {QUALCORD_BUILD}
                            </span>
                        </div>
                        <div style={{ fontSize: "12px", color: "#a1a1aa", marginTop: "3px" }}>
                            Erfolgreich installiert — Änderungen &amp; Updates im Überblick
                        </div>
                    </div>
                </div>
            }
        >
            <div
                style={{
                    display: "flex",
                    flexDirection: "column",
                    height: "min(70vh, 595px)",
                    minHeight: "420px",
                    padding: "4px 6px 6px"
                }}
            >
                {/* Fixed Tab Switcher */}
                <div
                    style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        paddingBottom: "12px",
                        borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
                        flexShrink: 0
                    }}
                >
                    <button
                        type="button"
                        onClick={() => setActiveTab("features")}
                        style={{
                            flex: 1,
                            background: activeTab === "features" ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.03)",
                            border: activeTab === "features" ? "1px solid rgba(255, 255, 255, 0.35)" : "1px solid rgba(255, 255, 255, 0.08)",
                            color: activeTab === "features" ? "#ffffff" : "#a1a1aa",
                            padding: "8px 12px",
                            borderRadius: "8px",
                            fontWeight: 700,
                            fontSize: "12.5px",
                            cursor: "pointer",
                            transition: "all 0.15s ease"
                        }}
                    >
                        ◈ Highlights &amp; Features
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("commits")}
                        style={{
                            flex: 1,
                            background: activeTab === "commits" ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.03)",
                            border: activeTab === "commits" ? "1px solid rgba(255, 255, 255, 0.35)" : "1px solid rgba(255, 255, 255, 0.08)",
                            color: activeTab === "commits" ? "#ffffff" : "#a1a1aa",
                            padding: "8px 12px",
                            borderRadius: "8px",
                            fontWeight: 700,
                            fontSize: "12.5px",
                            cursor: "pointer",
                            transition: "all 0.15s ease",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "6px"
                        }}
                    >
                        <span>📋 GitHub Changelog</span>
                        {commits.length > 0 && (
                            <span
                                style={{
                                    background: "rgba(255, 255, 255, 0.12)",
                                    color: "#f2f3f5",
                                    fontSize: "10.5px",
                                    padding: "1px 6px",
                                    borderRadius: "999px",
                                    fontWeight: 700
                                }}
                            >
                                {commits.length}
                            </span>
                        )}
                    </button>
                </div>

                {/* Scrollable Body */}
                <div
                    className="vc-qualcord-update-scroll"
                    style={{
                        flex: 1,
                        minHeight: 0,
                        overflowY: "auto",
                        padding: "14px 8px 10px 0",
                        display: "flex",
                        flexDirection: "column",
                        gap: "10px"
                    }}
                >
                    {activeTab === "features" && (
                        <>
                            {HIGHLIGHTS.map(item => (
                                <div
                                    key={item.id}
                                    style={{
                                        background: "rgba(255, 255, 255, 0.035)",
                                        border: "1px solid rgba(255, 255, 255, 0.08)",
                                        borderLeft: `4px solid ${item.accent}`,
                                        borderRadius: "10px",
                                        padding: "13px 15px",
                                        display: "flex",
                                        flexDirection: "column",
                                        gap: "6px"
                                    }}
                                >
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                                        <div style={{ fontWeight: 800, fontSize: "13.5px", color: "#ffffff", display: "flex", alignItems: "center", gap: "8px" }}>
                                            <span>{item.icon} {item.title}</span>
                                        </div>
                                        {item.badge && (
                                            <span
                                                style={{
                                                    background: item.badge.bg,
                                                    color: item.badge.color,
                                                    fontSize: "10px",
                                                    padding: "2px 7px",
                                                    borderRadius: "999px",
                                                    fontWeight: 800,
                                                    flexShrink: 0
                                                }}
                                            >
                                                {item.badge.text}
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ fontSize: "12.5px", color: "#dbdee1", lineHeight: "1.5" }}>
                                        {item.description()}
                                    </div>
                                </div>
                            ))}
                        </>
                    )}

                    {activeTab === "commits" && (
                        <>
                            {/* Search + Refresh Bar */}
                            <div style={{ display: "flex", gap: "8px", marginBottom: "2px" }}>
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={e => setSearchQuery(e.target.value)}
                                    placeholder="Commits durchsuchen (Titel, Hash, Autor)..."
                                    style={{
                                        flex: 1,
                                        background: "rgba(0, 0, 0, 0.28)",
                                        border: "1px solid rgba(255, 255, 255, 0.1)",
                                        borderRadius: "8px",
                                        padding: "7px 11px",
                                        color: "#f2f3f5",
                                        fontSize: "12.5px",
                                        outline: "none"
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => loadCommits(true)}
                                    disabled={commitsLoading}
                                    title="Changelog neu laden"
                                    style={{
                                        background: "rgba(255, 255, 255, 0.06)",
                                        border: "1px solid rgba(255, 255, 255, 0.1)",
                                        color: "#f2f3f5",
                                        borderRadius: "8px",
                                        padding: "7px 11px",
                                        fontSize: "12px",
                                        fontWeight: 600,
                                        cursor: commitsLoading ? "wait" : "pointer",
                                        opacity: commitsLoading ? 0.6 : 1,
                                        flexShrink: 0
                                    }}
                                >
                                    🔄
                                </button>
                            </div>

                            {commitsLoading ? (
                                <div style={{ textAlign: "center", padding: "48px 16px", color: "#949ba4", fontSize: "13px" }}>
                                    Lade aktuelle Commits von GitHub...
                                </div>
                            ) : commitsError ? (
                                <div
                                    style={{
                                        textAlign: "center",
                                        padding: "32px 16px",
                                        color: "#f38ba8",
                                        fontSize: "13px",
                                        display: "flex",
                                        flexDirection: "column",
                                        alignItems: "center",
                                        gap: "10px"
                                    }}
                                >
                                    <span>GitHub Changelog konnte gerade nicht geladen werden.</span>
                                    <button
                                        type="button"
                                        onClick={() => loadCommits(true)}
                                        style={{
                                            background: "rgba(255, 255, 255, 0.14)",
                                            border: "1px solid rgba(255, 255, 255, 0.3)",
                                            color: "#ffffff",
                                            borderRadius: "6px",
                                            padding: "6px 14px",
                                            fontSize: "12px",
                                            fontWeight: 700,
                                            cursor: "pointer"
                                        }}
                                    >
                                        Erneut versuchen
                                    </button>
                                </div>
                            ) : filteredCommits.length === 0 ? (
                                <div style={{ textAlign: "center", padding: "40px 16px", color: "#949ba4", fontSize: "13px" }}>
                                    Keine passenden Commits gefunden.
                                </div>
                            ) : (
                                filteredCommits.map((c, i) => (
                                    <a
                                        key={c.fullHash || c.hash + i}
                                        className="vc-qualcord-update-commit"
                                        href={c.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        style={{
                                            background: "rgba(255, 255, 255, 0.035)",
                                            border: "1px solid rgba(255, 255, 255, 0.08)",
                                            borderRadius: "8px",
                                            padding: "11px 13px",
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: "6px",
                                            textDecoration: "none",
                                            transition: "border-color 0.15s ease"
                                        }}
                                    >
                                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px" }}>
                                            <div
                                                style={{
                                                    fontSize: "13px",
                                                    fontWeight: 600,
                                                    color: "#f2f3f5",
                                                    lineHeight: "1.4",
                                                    wordBreak: "break-word"
                                                }}
                                            >
                                                {c.message}
                                            </div>
                                            <code
                                                style={{
                                                    background: "rgba(255, 255, 255, 0.12)",
                                                    color: "#e4e4e7",
                                                    padding: "2px 7px",
                                                    borderRadius: "5px",
                                                    fontSize: "11px",
                                                    fontFamily: "Consolas, monospace",
                                                    flexShrink: 0
                                                }}
                                            >
                                                {c.hash}
                                            </code>
                                        </div>
                                        {c.details && (
                                            <div style={{ fontSize: "11.5px", color: "#a1a1aa", lineHeight: "1.35" }}>
                                                {c.details}
                                            </div>
                                        )}
                                        <div style={{ fontSize: "11px", color: "#71717a" }}>
                                            {c.author}{c.date ? ` • ${c.date}` : ""}
                                        </div>
                                    </a>
                                ))
                            )}
                        </>
                    )}
                </div>

                {/* Fixed Footer */}
                <div
                    style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "10px",
                        paddingTop: "12px",
                        borderTop: "1px solid rgba(255, 255, 255, 0.08)",
                        flexShrink: 0
                    }}
                >
                    <div style={{ display: "flex", gap: "14px", alignItems: "center" }}>
                        <a
                            href={DISCORD_INVITE}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                                fontSize: "12px",
                                color: "#e4e4e7",
                                textDecoration: "none",
                                fontWeight: 600,
                                display: "flex",
                                alignItems: "center",
                                gap: "4px"
                            }}
                        >
                            💬 Discord
                        </a>
                        <a
                            href={`https://github.com/${GITHUB_REPO}`}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                                fontSize: "12px",
                                color: "#d4d4d8",
                                textDecoration: "none",
                                fontWeight: 600,
                                display: "flex",
                                alignItems: "center",
                                gap: "4px"
                            }}
                        >
                            ⭐ GitHub
                        </a>
                    </div>
                    <button
                        type="button"
                        onClick={props.onClose}
                        style={{
                            background: "#ffffff",
                            color: "#09090b",
                            border: "none",
                            borderRadius: "8px",
                            padding: "8px 20px",
                            fontWeight: 800,
                            fontSize: "13px",
                            cursor: "pointer",
                            boxShadow: "0 2px 10px rgba(255, 255, 255, 0.18)"
                        }}
                    >
                        Schließen
                    </button>
                </div>
            </div>
        </Modal>
    );
}
