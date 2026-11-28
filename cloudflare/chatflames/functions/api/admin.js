import {
    bumpUserRevisions,
    canonicalPair,
    getUtcDayKey,
    handleOptions,
    isValidDay,
    isValidSnowflake,
    json,
    listAllPairs,
    normalizeRecord,
    requireKv,
    shiftDay,
    verifyAdmin
} from "./_shared.js";

export async function onRequestOptions() {
    return handleOptions();
}

export async function onRequestGet({ request, env }) {
    const kvErr = requireKv(env);
    if (kvErr) return kvErr;
    const authErr = verifyAdmin(request, env);
    if (authErr) return authErr;

    const pairs = await listAllPairs(env.FLAMES_KV);
    pairs.sort((a, b) => (b.streak - a.streak) || (b.updatedAt - a.updatedAt));

    return json({
        ok: true,
        pairs,
        utcDay: getUtcDayKey(),
        serverTime: Date.now()
    });
}

export async function onRequestPost({ request, env }) {
    const kvErr = requireKv(env);
    if (kvErr) return kvErr;
    const authErr = verifyAdmin(request, env);
    if (authErr) return authErr;

    let body;
    try {
        body = await request.json();
    } catch {
        return json({ ok: false, error: "Ungueltiges JSON" }, 400);
    }

    const action = String(body?.action || "set");
    const uA = String(body?.user1Id || "").trim();
    const uB = String(body?.user2Id || "").trim();
    if (!isValidSnowflake(uA) || !isValidSnowflake(uB) || uA === uB) {
        return json({ ok: false, error: "Bitte zwei verschiedene gueltige Discord User-IDs eingeben." }, 400);
    }

    const { key, user1Id, user2Id, firstIsA } = canonicalPair(uA, uB);

    if (action === "delete") {
        await env.FLAMES_KV.delete(key);
        await bumpUserRevisions(env.FLAMES_KV, [user1Id, user2Id], Date.now());
        return json({ ok: true, deleted: true, key });
    }

    const existing = await env.FLAMES_KV.get(key, "json");
    const rec = normalizeRecord(existing, user1Id, user2Id);

    const nA = typeof body?.user1Name === "string" ? body.user1Name.trim().slice(0, 64) : "";
    const nB = typeof body?.user2Name === "string" ? body.user2Name.trim().slice(0, 64) : "";
    if (firstIsA) {
        if (nA) rec.user1Name = nA;
        if (nB) rec.user2Name = nB;
    } else {
        if (nB) rec.user1Name = nB;
        if (nA) rec.user2Name = nA;
    }

    const baseDay = isValidDay(body?.day) ? body.day : getUtcDayKey();
    const yesterday = shiftDay(baseDay, -1);
    const dayMode = body?.dayMode === "yesterday" ? "yesterday" : "today";
    const targetDay = dayMode === "yesterday" ? yesterday : baseDay;
    const now = Date.now();

    if (action === "restore") {
        const addDays = Math.max(0, Math.floor(Number(body?.addDays) || 0));
        rec.streak = Math.max(1, rec.streak + addDays);
        rec.lastCompletedDay = targetDay;
        if (dayMode === "today") {
            rec.user1TodayDay = baseDay;
            rec.user2TodayDay = baseDay;
        }
        rec.lastActivityAt = now;
        rec.restoredByAdmin = true;
        rec.updatedAt = now;
    } else {
        // action === "set"
        const targetStreak = Math.max(1, Math.min(99999, Math.floor(Number(body?.streak) || 1)));
        rec.streak = targetStreak;
        rec.lastCompletedDay = targetDay;
        if (dayMode === "today") {
            rec.user1TodayDay = baseDay;
            rec.user2TodayDay = baseDay;
        } else {
            rec.user1TodayDay = yesterday;
            rec.user2TodayDay = yesterday;
        }
        rec.lastActivityAt = now;
        rec.restoredByAdmin = true;
        rec.updatedAt = now;
    }

    await env.FLAMES_KV.put(key, JSON.stringify(rec));
    await bumpUserRevisions(env.FLAMES_KV, [user1Id, user2Id], now);

    return json({ ok: true, pair: rec });
}
