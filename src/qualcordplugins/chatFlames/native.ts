/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent } from "electron";

export async function syncRequest(
    _: IpcMainInvokeEvent,
    url: string,
    method: "GET" | "POST",
    body?: string
) {
    const parsed = new URL(url);
    const isLocalhost = parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (parsed.protocol !== "https:" && !isLocalhost) {
        throw new Error(`Unsupported ChatFlames URL protocol: ${parsed.protocol}`);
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
