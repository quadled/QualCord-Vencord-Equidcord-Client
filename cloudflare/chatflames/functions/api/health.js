import { getUtcDayKey, handleOptions, json } from "./_shared.js";

export async function onRequestOptions() {
    return handleOptions();
}

export async function onRequestGet({ env }) {
    return json({
        ok: true,
        service: "Qualcord ChatFlames Sync",
        kvBound: Boolean(env?.FLAMES_KV),
        adminConfigured: Boolean(env?.ADMIN_PASSWORD),
        utcDay: getUtcDayKey(),
        serverTime: Date.now()
    });
}
