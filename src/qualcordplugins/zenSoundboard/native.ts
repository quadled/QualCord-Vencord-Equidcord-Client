/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent } from "electron";

export interface MyInstantsItem {
    name: string;
    slug: string;
    sound: string;
    color: string;
    image: string | null;
    description: string;
    tags: string;
}

export async function searchMyInstants(
    _: IpcMainInvokeEvent,
    query: string,
    page = 1
): Promise<{ ok: boolean; status: number; results: MyInstantsItem[]; hasNext: boolean; count: number; error?: string; }> {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const trimmed = (query ?? "").trim();
    const params = new URLSearchParams({ format: "json", page: String(safePage) });
    if (trimmed) params.set("name", trimmed);

    const url = `https://www.myinstants.com/api/v1/instants/?${params.toString()}`;
    try {
        const res = await fetch(url, {
            headers: {
                Accept: "application/json",
                "User-Agent": "ZenCord-Soundboard/1.0"
            },
            signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) {
            return { ok: false, status: res.status, results: [], hasNext: false, count: 0, error: `HTTP ${res.status}` };
        }
        const json = await res.json() as {
            count?: number;
            next?: string | null;
            results?: MyInstantsItem[];
        };
        const results = Array.isArray(json.results)
            ? json.results.filter(item => item && typeof item.sound === "string" && item.sound.startsWith("http"))
            : [];
        return {
            ok: true,
            status: res.status,
            results,
            hasNext: Boolean(json.next),
            count: Number(json.count ?? results.length)
        };
    } catch (e: any) {
        return {
            ok: false,
            status: 0,
            results: [],
            hasNext: false,
            count: 0,
            error: e?.message ?? String(e)
        };
    }
}

export async function fetchAudioBytes(
    _: IpcMainInvokeEvent,
    url: string
): Promise<{ ok: boolean; mimeType: string; bytes: Uint8Array | null; error?: string; }> {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            return { ok: false, mimeType: "", bytes: null, error: `Unsupported protocol: ${parsed.protocol}` };
        }

        const res = await fetch(url, {
            headers: { "User-Agent": "ZenCord-Soundboard/1.0" },
            signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) {
            return { ok: false, mimeType: "", bytes: null, error: `HTTP ${res.status}` };
        }

        const buf = await res.arrayBuffer();
        const mimeType = res.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg";
        return {
            ok: true,
            mimeType,
            bytes: new Uint8Array(buf)
        };
    } catch (e: any) {
        return {
            ok: false,
            mimeType: "",
            bytes: null,
            error: e?.message ?? String(e)
        };
    }
}

export async function syncSoundboard(
    _: IpcMainInvokeEvent,
    url: string,
    method: "GET" | "POST",
    body?: string
): Promise<{ ok: boolean; status: number; data: any; }> {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            throw new Error(`Unsupported Soundboard sync URL protocol: ${parsed.protocol}`);
        }

        const res = await fetch(url, {
            method,
            headers: body
                ? { "Content-Type": "application/json", "User-Agent": "ZenCord-Soundboard/1.0" }
                : { "User-Agent": "ZenCord-Soundboard/1.0" },
            body,
            signal: AbortSignal.timeout(8000)
        });

        const text = await res.text();
        try {
            return { ok: res.ok, status: res.status, data: JSON.parse(text) };
        } catch {
            return { ok: res.ok, status: res.status, data: null };
        }
    } catch {
        return { ok: false, status: 0, data: null };
    }
}
