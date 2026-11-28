import { onRequestGet as healthGet, onRequestOptions as healthOptions } from "../functions/api/health.js";
import { onRequestGet as flamesGet, onRequestPost as flamesPost, onRequestOptions as flamesOptions } from "../functions/api/flames.js";
import { onRequestGet as adminGet, onRequestPost as adminPost, onRequestOptions as adminOptions } from "../functions/api/admin.js";

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const method = request.method.toUpperCase();
        const context = { request, env, ctx };

        if (url.pathname === "/api/health") {
            if (method === "OPTIONS") return healthOptions(context);
            if (method === "GET") return healthGet(context);
            return new Response("Method Not Allowed", { status: 405 });
        }

        if (url.pathname === "/api/flames") {
            if (method === "OPTIONS") return flamesOptions(context);
            if (method === "GET") return flamesGet(context);
            if (method === "POST") return flamesPost(context);
            return new Response("Method Not Allowed", { status: 405 });
        }

        if (url.pathname === "/api/admin") {
            if (method === "OPTIONS") return adminOptions(context);
            if (method === "GET") return adminGet(context);
            if (method === "POST") return adminPost(context);
            return new Response("Method Not Allowed", { status: 405 });
        }

        if (env?.ASSETS) {
            return env.ASSETS.fetch(request);
        }

        return new Response("Not Found", { status: 404 });
    }
};
