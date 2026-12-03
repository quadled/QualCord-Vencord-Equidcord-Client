/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { addUserAreaButton, removeUserAreaButton, UserAreaButton, UserAreaRenderProps } from "@api/UserArea";
import { settings as declutterSettings } from "@qualcordplugins/declutter";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import {
    ApplicationStreamingStore,
    MediaEngineStore,
    React,
    ReactDOM,
    SelectedChannelStore,
    useEffect,
    useRef,
    useState,
    useStateFromStores,
    VoiceActions
} from "@webpack/common";

import managedStyle from "./styles.css?managed";

const AUDIO_BUTTON_ID = "zc-compact-audio-hub";
const VOICE_BUTTON_ID = "zc-compact-voice-hub";

const settings = definePluginSettings({
    compactVoiceActions: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Kamera, Screen Share, Aktivitäten & Soundboard im Call oben als kompaktes Hover-Menü bündeln (spart Platz im Voice-Panel)."
    }
});

const shouldPatchAudioMenus = () => !(isPluginEnabled("Declutter") && declutterSettings.store.removeAudioMenus);

function MicIcon({ muted, className }: { muted: boolean; className?: string; }) {
    return (
        <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none">
            {muted ? (
                <>
                    <path
                        fill="var(--status-danger, #f23f42)"
                        d="M21.7 2.3a1 1 0 0 1 0 1.4l-4.23 4.23a.25.25 0 0 0-.07.18v3.13A5.52 5.52 0 0 1 12.1 16.8a5.4 5.4 0 0 1-2.55-.53.25.25 0 0 0-.29.04l-1.15 1.15a.25.25 0 0 0 .06.4c.88.43 1.85.7 2.83.8v2.34H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-2.34a7.5 7.5 0 0 0 6.4-7.42V7a1 1 0 1 0-2 0v4.24a5.5 5.5 0 0 1-.16 1.3l-1.4-1.4V6.82a5.4 5.4 0 0 0-.05-.75l5.51-5.51a1 1 0 0 1 1.4 0Z"
                    />
                    <path
                        fill="var(--status-danger, #f23f42)"
                        d="M15.4 4.18A4 4 0 0 0 8 6.24v4.78a.25.25 0 0 0 .43.17l6.9-6.9a.25.25 0 0 0 .07-.11ZM6.6 12.82V11.24a1 1 0 1 0-2 0 7.46 7.46 0 0 0 1.24 4.12.25.25 0 0 0 .38.04l.38-.38a1 1 0 0 0 0-1.2v-1Z"
                    />
                    <path
                        fill="var(--status-danger, #f23f42)"
                        d="M3.7 20.3a1 1 0 0 1-1.4-1.4l18-18a1 1 0 1 1 1.4 1.4l-18 18Z"
                    />
                </>
            ) : (
                <path
                    fill="currentColor"
                    d="M12 2a4 4 0 0 0-4 4v5a4 4 0 0 0 8 0V6a4 4 0 0 0-4-4ZM6.6 10.24a1 1 0 1 0-2 0A7.42 7.42 0 0 0 11 17.58V21H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-3.42a7.42 7.42 0 0 0 6.4-7.34 1 1 0 1 0-2 0 5.4 5.4 0 0 1-10.8 0Z"
                />
            )}
        </svg>
    );
}

function HeadphonesIcon({ deaf, className }: { deaf: boolean; className?: string; }) {
    return (
        <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none">
            {deaf ? (
                <>
                    <path
                        fill="var(--status-danger, #f23f42)"
                        d="M12 2.5A9.5 9.5 0 0 0 2.5 12v4.75A3.25 3.25 0 0 0 5.75 20h1.5A1.75 1.75 0 0 0 9 18.25v-4.5A1.75 1.75 0 0 0 7.25 12H4.5A7.5 7.5 0 0 1 17.1 6.5l1.42-1.42A9.46 9.46 0 0 0 12 2.5ZM19.5 12h-2.75A1.75 1.75 0 0 0 15 13.75v4.5c0 .97.78 1.75 1.75 1.75h1.5a3.25 3.25 0 0 0 3.25-3.25V12c0-1.42-.31-2.77-.87-3.98l-1.56 1.56c.28.76.43 1.57.43 2.42Z"
                    />
                    <path
                        fill="var(--status-danger, #f23f42)"
                        d="M3.7 20.3a1 1 0 0 1-1.4-1.4l18-18a1 1 0 1 1 1.4 1.4l-18 18Z"
                    />
                </>
            ) : (
                <path
                    fill="currentColor"
                    d="M12 2.5A9.5 9.5 0 0 0 2.5 12v4.75A3.25 3.25 0 0 0 5.75 20h1.5A1.75 1.75 0 0 0 9 18.25v-4.5A1.75 1.75 0 0 0 7.25 12H4.5a7.5 7.5 0 0 1 15 0h-2.75A1.75 1.75 0 0 0 15 13.75v4.5c0 .97.78 1.75 1.75 1.75h1.5a3.25 3.25 0 0 0 3.25-3.25V12A9.5 9.5 0 0 0 12 2.5Z"
                />
            )}
        </svg>
    );
}

function VoiceToolsIcon({ live }: { live: boolean; }) {
    return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
            <path
                fill={live ? "var(--status-positive, #23a55a)" : "currentColor"}
                d="M4 4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h6v2H7a1 1 0 1 0 0 2h10a1 1 0 1 0 0-2h-3v-2h6a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2H4Zm0 2h16v8H4V6Z"
            />
            {live && (
                <circle cx="19" cy="5" r="3" fill="var(--status-positive, #23a55a)" />
            )}
        </svg>
    );
}

function forwardContextMenu(selector: string, e: React.MouseEvent) {
    const el = document.querySelector(selector);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    el.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: e.clientX,
        clientY: e.clientY
    }));
}

function CompactAudioHubButton({ nameplate, iconForeground }: UserAreaRenderProps) {
    const { muted, deaf } = useStateFromStores([MediaEngineStore], () => ({
        muted: MediaEngineStore.isSelfMute(),
        deaf: MediaEngineStore.isSelfDeaf(),
    }));

    const [hovered, setHovered] = useState(false);
    const [coords, setCoords] = useState<{ left: number; top: number; } | null>(null);
    const hubRef = useRef<HTMLDivElement | null>(null);
    const closeTimerRef = useRef<number | null>(null);
    const clickTimerRef = useRef<number | null>(null);

    const updatePosition = () => {
        const rect = hubRef.current?.getBoundingClientRect();
        if (!rect) return;
        const left = Math.max(54, Math.min(rect.left + rect.width / 2, window.innerWidth - 54));
        setCoords({ left, top: rect.top - 8 });
    };

    const clearCloseTimer = () => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    };

    const handleEnter = () => {
        clearCloseTimer();
        updatePosition();
        setHovered(true);
    };

    const handleLeave = () => {
        clearCloseTimer();
        closeTimerRef.current = window.setTimeout(() => {
            setHovered(false);
        }, 160);
    };

    useEffect(() => () => {
        clearCloseTimer();
        if (clickTimerRef.current !== null) {
            window.clearTimeout(clickTimerRef.current);
        }
    }, []);

    useEffect(() => {
        if (!hovered) return;
        updatePosition();
        const onWindowChange = () => updatePosition();
        window.addEventListener("resize", onWindowChange);
        return () => window.removeEventListener("resize", onWindowChange);
    }, [hovered]);

    const handleTriggerClick = () => {
        if (clickTimerRef.current !== null) {
            window.clearTimeout(clickTimerRef.current);
            clickTimerRef.current = null;
            VoiceActions.toggleSelfDeaf();
            return;
        }

        clickTimerRef.current = window.setTimeout(() => {
            clickTimerRef.current = null;
            VoiceActions.toggleSelfMute();
        }, 230);
    };

    const activeIcon = deaf
        ? <HeadphonesIcon deaf={true} className={iconForeground} />
        : <MicIcon muted={muted} className={iconForeground} />;

    return (
        <div
            ref={hubRef}
            className="zc-audio-hub"
            onMouseEnter={handleEnter}
            onMouseLeave={handleLeave}
        >
            <UserAreaButton
                tooltipText={void 0}
                icon={activeIcon}
                role="switch"
                aria-label="Mute (1x Klick) / Full Mute (2x Klick)"
                aria-checked={deaf || muted}
                redGlow={deaf || muted}
                plated={nameplate != null}
                onClick={handleTriggerClick}
            />
            {hovered && coords && ReactDOM.createPortal(
                <div
                    className="zc-audio-menu"
                    style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
                    onMouseEnter={handleEnter}
                    onMouseLeave={handleLeave}
                >
                    <button
                        type="button"
                        className={`zc-audio-item${muted ? " active" : ""}`}
                        aria-label={muted ? "Stummschaltung aufheben" : "Stummschalten"}
                        aria-pressed={muted}
                        onClick={() => VoiceActions.toggleSelfMute()}
                        onContextMenu={e => forwardContextMenu(".zc-compact-mic", e)}
                    >
                        <MicIcon muted={muted} />
                    </button>
                    <button
                        type="button"
                        className={`zc-audio-item${deaf ? " active" : ""}`}
                        aria-label={deaf ? "Ein- und Ausgabe aktivieren" : "Full Mute"}
                        aria-pressed={deaf}
                        onClick={() => VoiceActions.toggleSelfDeaf()}
                        onContextMenu={e => forwardContextMenu(".zc-compact-deafen", e)}
                    >
                        <HeadphonesIcon deaf={deaf} />
                    </button>
                </div>,
                document.body
            )}
        </div>
    );
}

function findConnectionButtonsHost(): HTMLElement | null {
    const conn = document.querySelector<HTMLElement>('[class*="panels_"] [class*="connection_"]');
    if (!conn) return null;
    const buttons = conn.querySelectorAll<HTMLButtonElement>("button");
    if (!buttons.length) return null;
    const lastBtn = buttons[buttons.length - 1];
    return lastBtn.parentElement;
}

function VoiceActionsHubButton() {
    const { compactVoiceActions } = settings.use(["compactVoiceActions"]);
    const inVoice = useStateFromStores([SelectedChannelStore], () => Boolean(SelectedChannelStore.getVoiceChannelId()));
    const isVideoOrStream = useStateFromStores(
        [MediaEngineStore, ApplicationStreamingStore],
        () => MediaEngineStore.isVideoEnabled() || Boolean(ApplicationStreamingStore.getCurrentUserActiveStream())
    );

    const [slotEl, setSlotEl] = useState<HTMLElement | null>(null);
    const [hovered, setHovered] = useState(false);
    const btnRef = useRef<HTMLButtonElement | null>(null);
    const closeTimerRef = useRef<number | null>(null);
    const isOpen = compactVoiceActions && inVoice && hovered;

    useEffect(() => {
        document.body.classList.toggle("zc-voice-compact-enabled", compactVoiceActions && inVoice);
        return () => {
            document.body.classList.remove("zc-voice-compact-enabled", "zc-voice-actions-open");
        };
    }, [compactVoiceActions, inVoice]);

    useEffect(() => {
        if (!compactVoiceActions || !inVoice) {
            document.querySelectorAll(".zc-voice-slot").forEach(el => el.remove());
            setSlotEl(null);
            return;
        }

        const ensureSlot = () => {
            const host = findConnectionButtonsHost();
            if (!host) {
                setSlotEl(prev => (prev && !document.body.contains(prev) ? null : prev));
                return;
            }
            let existing = host.querySelector<HTMLElement>(":scope > .zc-voice-slot");
            if (!existing) {
                existing = document.createElement("span");
                existing.className = "zc-voice-slot";
                host.insertBefore(existing, host.firstChild);
            }
            setSlotEl(prev => (prev === existing ? prev : existing));
        };

        ensureSlot();
        const panelsRoot = document.querySelector('[class*="panels_"]') || document.body;
        const observer = new MutationObserver(ensureSlot);
        observer.observe(panelsRoot, { childList: true, subtree: true });

        return () => {
            observer.disconnect();
            document.querySelectorAll(".zc-voice-slot").forEach(el => el.remove());
            setSlotEl(null);
        };
    }, [compactVoiceActions, inVoice]);

    const updatePosition = () => {
        const rect = btnRef.current?.getBoundingClientRect();
        if (!rect) return;
        const left = Math.max(115, Math.min(rect.left + rect.width / 2, window.innerWidth - 115));
        document.documentElement.style.setProperty("--zc-vc-left", `${Math.round(left)}px`);
        document.documentElement.style.setProperty("--zc-vc-top", `${Math.round(rect.top - 8)}px`);
    };

    const clearCloseTimer = () => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    };

    const handleEnter = () => {
        clearCloseTimer();
        updatePosition();
        setHovered(true);
    };

    const handleLeave = () => {
        clearCloseTimer();
        closeTimerRef.current = window.setTimeout(() => {
            setHovered(false);
        }, 200);
    };

    useEffect(() => {
        document.body.classList.toggle("zc-voice-actions-open", isOpen);
        if (!isOpen) return;

        updatePosition();
        const bar = document.querySelector<HTMLElement>('[class*="panels_"] [class*="actionButtons_"]');
        if (bar) {
            bar.addEventListener("mouseenter", handleEnter);
            bar.addEventListener("mouseleave", handleLeave);
        }
        window.addEventListener("resize", updatePosition);

        return () => {
            document.body.classList.remove("zc-voice-actions-open");
            if (bar) {
                bar.removeEventListener("mouseenter", handleEnter);
                bar.removeEventListener("mouseleave", handleLeave);
            }
            window.removeEventListener("resize", updatePosition);
        };
    }, [isOpen]);

    useEffect(() => clearCloseTimer, []);

    if (!compactVoiceActions || !inVoice || !slotEl) return null;

    return ReactDOM.createPortal(
        <button
            ref={btnRef}
            type="button"
            className={`zc-voice-hub-btn${isVideoOrStream ? " live" : ""}`}
            aria-label="Call-Aktionen"
            onMouseEnter={handleEnter}
            onMouseLeave={handleLeave}
        >
            <VoiceToolsIcon live={isVideoOrStream} />
        </button>,
        slotEl
    );
}

export default definePlugin({
    name: "CompactAudioButtons",
    description: "1x Mute / 2x Full Mute + Hover-Menü unten und Call-Aktionen (Kamera, Stream, Aktivitäten, Soundboard) als kompaktes Hover-Icon oben im Voice-Panel.",
    tags: ["Appearance", "Voice", "Customisation"],
    authors: [Devs.Qualcord],
    dependencies: ["UserAreaAPI"],
    enabledByDefault: true,
    settings,
    managedStyle,

    patches: [
        {
            find: '"MicrophoneButton"',
            predicate: shouldPatchAudioMenus,
            replacement: [
                {
                    match: /(?<=#{intl::MUTE}\),)className:\i\.\i,/,
                    replace: 'className:"zc-compact-mic",',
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
                    replace: 'className:"zc-compact-deafen",',
                },
                {
                    match: /,\(0,\i\.jsxs?\)\(\i\.\i,\{.{0,650}#{intl::ACCOUNT_OUTPUT_OPTIONS}\)\}\)(?=\])/,
                    replace: "",
                },
            ],
        },
    ],

    start() {
        addUserAreaButton(AUDIO_BUTTON_ID, props => <CompactAudioHubButton {...props} />, 100);
        addUserAreaButton(VOICE_BUTTON_ID, () => <VoiceActionsHubButton />, 101);
    },

    stop() {
        removeUserAreaButton(AUDIO_BUTTON_ID);
        removeUserAreaButton(VOICE_BUTTON_ID);
        document.querySelectorAll(".zc-voice-slot").forEach(el => el.remove());
        document.body.classList.remove("zc-voice-compact-enabled", "zc-voice-actions-open");
    },
});
