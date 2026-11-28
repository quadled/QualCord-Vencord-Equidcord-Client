const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Password",
    "Access-Control-Max-Age": "86400"
};

export function handleOptions() {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...CORS_HEADERS
        }
    });
}

export function requireKv(env) {
    if (!env || !env.FLAMES_KV) {
        return json({
            ok: false,
            error: "KV Namespace Binding 'FLAMES_KV' fehlt in den Cloudflare Pages Einstellungen (Settings -> Functions -> KV namespace bindings)."
        }, 500);
    }
    return null;
}

export function verifyAdmin(request, env) {
    const expected = env?.ADMIN_PASSWORD;
    if (!expected) {
        return json({
            ok: false,
            error: "Environment Variable 'ADMIN_PASSWORD' ist in Cloudflare Pages nicht gesetzt."
        }, 503);
    }

    const headerPass = request.headers.get("X-Admin-Password");
    const authHeader = request.headers.get("Authorization") || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const provided = (headerPass || bearer || "").trim();

    if (!provided || provided !== String(expected).trim()) {
        return json({ ok: false, error: "Falsches Admin-Passwort." }, 401);
    }
    return null;
}

export function isValidSnowflake(id) {
    return typeof id === "string" && /^\d{15,22}$/.test(id.trim());
}

export function isValidDay(day) {
    return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day);
}

export function getUtcDayKey(date = new Date()) {
    return date.toISOString().slice(0, 10);
}

export function shiftDay(dayKey, deltaDays) {
    if (!isValidDay(dayKey)) return dayKey;
    const [y, m, d] = dayKey.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
}

export function canonicalPair(a, b) {
    const sa = String(a).trim();
    const sb = String(b).trim();
    if (sa <= sb) {
        return { key: `pair:${sa}:${sb}`, user1Id: sa, user2Id: sb, firstIsA: true };
    }
    return { key: `pair:${sb}:${sa}`, user1Id: sb, user2Id: sa, firstIsA: false };
}

export function normalizeRecord(raw, fallbackUser1Id = "", fallbackUser2Id = "") {
    const r = raw && typeof raw === "object" ? raw : {};
    return {
        user1Id: String(r.user1Id || fallbackUser1Id || ""),
        user2Id: String(r.user2Id || fallbackUser2Id || ""),
        user1Name: typeof r.user1Name === "string" ? r.user1Name : "",
        user2Name: typeof r.user2Name === "string" ? r.user2Name : "",
        streak: Math.max(0, Number(r.streak) || 0),
        lastCompletedDay: isValidDay(r.lastCompletedDay) ? r.lastCompletedDay : null,
        user1TodayDay: isValidDay(r.user1TodayDay) ? r.user1TodayDay : null,
        user2TodayDay: isValidDay(r.user2TodayDay) ? r.user2TodayDay : null,
        lastActivityAt: Number(r.lastActivityAt) || 0,
        lastSource: r.lastSource === "talk" ? "talk" : "message",
        restoredByAdmin: Boolean(r.restoredByAdmin),
        updatedAt: Number(r.updatedAt) || Date.now()
    };
}

export async function listAllPairs(kv) {
    const keys = [];
    let cursor;
    do {
        const res = await kv.list({ prefix: "pair:", cursor });
        for (const k of res.keys) keys.push(k.name);
        cursor = res.list_complete ? undefined : res.cursor;
    } while (cursor);

    const records = await Promise.all(
        keys.map(async key => {
            const val = await kv.get(key, "json");
            if (!val) return null;
            const parts = key.split(":");
            return normalizeRecord(val, parts[1], parts[2]);
        })
    );

    return records.filter(Boolean);
}

export async function bumpUserRevisions(kv, userIds, rev = Date.now()) {
    const revStr = String(rev);
    const unique = Array.from(new Set(userIds.filter(Boolean).map(id => String(id).trim())));
    await Promise.all(unique.map(id => kv.put(`rev:${id}`, revStr)));
    return revStr;
}

export function toUserPerspective(rec, myId) {
    const iAmUser1 = rec.user1Id === myId;
    return {
        otherId: iAmUser1 ? rec.user2Id : rec.user1Id,
        otherName: iAmUser1 ? rec.user2Name : rec.user1Name,
        streak: rec.streak,
        lastCompletedDay: rec.lastCompletedDay,
        meTodayDay: iAmUser1 ? rec.user1TodayDay : rec.user2TodayDay,
        themTodayDay: iAmUser1 ? rec.user2TodayDay : rec.user1TodayDay,
        lastActivityAt: rec.lastActivityAt,
        lastSource: rec.lastSource,
        restoredByAdmin: rec.restoredByAdmin,
        updatedAt: rec.updatedAt
    };
}
