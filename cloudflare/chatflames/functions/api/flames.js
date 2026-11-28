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
    toUserPerspective
} from "./_shared.js";

export async function onRequestOptions() {
    return handleOptions();
}

export async function onRequestGet({ request, env }) {
    const kvErr = requireKv(env);
    if (kvErr) return kvErr;

    const url = new URL(request.url);
    const userId = (url.searchParams.get("userId") || "").trim();
    const clientRev = (url.searchParams.get("rev") || "").trim();
    if (!isValidSnowflake(userId)) {
        return json({ ok: false, error: "Ungueltige userId" }, 400);
    }

    const currentRev = await env.FLAMES_KV.get(`rev:${userId}`);
    const effectiveRev = currentRev || "init";
    if (clientRev && clientRev === effectiveRev) {
        return json({ ok: true, unchanged: true, rev: effectiveRev, serverTime: Date.now() });
    }

    const pairs = await listAllPairs(env.FLAMES_KV);
    const mine = pairs
        .filter(p => p.user1Id === userId || p.user2Id === userId)
        .map(p => toUserPerspective(p, userId));

    return json({ ok: true, unchanged: false, rev: effectiveRev, flames: mine, serverTime: Date.now() });
}

export async function onRequestPost({ request, env }) {
    const kvErr = requireKv(env);
    if (kvErr) return kvErr;

    let body;
    try {
        body = await request.json();
    } catch {
        return json({ ok: false, error: "Ungueltiges JSON" }, 400);
    }

    const userId = String(body?.userId || "").trim();
    const targetId = String(body?.targetId || "").trim();
    if (!isValidSnowflake(userId) || !isValidSnowflake(targetId) || userId === targetId) {
        return json({ ok: false, error: "Ungueltige User-IDs" }, 400);
    }

    const day = isValidDay(body?.day) ? body.day : getUtcDayKey();
    const prevDay = shiftDay(day, -1);
    const who = body?.who === "them" || body?.who === "both" ? body.who : "me";
    const source = body?.source === "talk" ? "talk" : "message";
    const requireBoth = body?.requireBothSides !== false;

    const { key, user1Id, user2Id, firstIsA } = canonicalPair(userId, targetId);
    const existing = await env.FLAMES_KV.get(key, "json");
    const rec = normalizeRecord(existing, user1Id, user2Id);

    const userName = typeof body?.userName === "string" ? body.userName.slice(0, 64) : "";
    const targetName = typeof body?.targetName === "string" ? body.targetName.slice(0, 64) : "";

    if (firstIsA) {
        if (userName) rec.user1Name = userName;
        if (targetName) rec.user2Name = targetName;
    } else {
        if (targetName) rec.user1Name = targetName;
        if (userName) rec.user2Name = userName;
    }

    // If streak was broken before yesterday, reset before updating today
    let changed = !existing;
    if (rec.lastCompletedDay && rec.lastCompletedDay !== day && rec.lastCompletedDay < prevDay) {
        if (rec.streak !== 0 || rec.restoredByAdmin) {
            rec.streak = 0;
            rec.restoredByAdmin = false;
            changed = true;
        }
    }

    // If a prior legacy 1-sided record had streak=1 today with only one side, keep it as Day-1 start until both write
    if (requireBoth && !rec.restoredByAdmin && rec.lastCompletedDay === day && rec.streak === 1) {
        const bothDone = rec.user1TodayDay === day && rec.user2TodayDay === day;
        if (!bothDone) {
            rec.streak = 0;
            rec.lastCompletedDay = null;
            changed = true;
        }
    }

    if (who === "both") {
        if (rec.user1TodayDay !== day) { rec.user1TodayDay = day; changed = true; }
        if (rec.user2TodayDay !== day) { rec.user2TodayDay = day; changed = true; }
    } else if ((who === "me" && firstIsA) || (who === "them" && !firstIsA)) {
        if (rec.user1TodayDay !== day) { rec.user1TodayDay = day; changed = true; }
    } else {
        if (rec.user2TodayDay !== day) { rec.user2TodayDay = day; changed = true; }
    }

    const now = Date.now();
    const completed = requireBoth
        ? (rec.user1TodayDay === day && rec.user2TodayDay === day)
        : (rec.user1TodayDay === day || rec.user2TodayDay === day);

    if (completed && rec.lastCompletedDay !== day) {
        rec.streak = rec.lastCompletedDay === prevDay ? Math.max(1, rec.streak + 1) : 1;
        rec.lastCompletedDay = day;
        rec.restoredByAdmin = false;
        changed = true;
    }

    if (!changed) {
        return json({
            ok: true,
            unchanged: true,
            flame: toUserPerspective(rec, userId),
            serverTime: now
        });
    }

    rec.lastActivityAt = now;
    rec.lastSource = source;
    rec.updatedAt = now;

    await env.FLAMES_KV.put(key, JSON.stringify(rec));
    const rev = await bumpUserRevisions(env.FLAMES_KV, [user1Id, user2Id], now);

    return json({
        ok: true,
        rev,
        flame: toUserPerspective(rec, userId),
        serverTime: now
    });
}
