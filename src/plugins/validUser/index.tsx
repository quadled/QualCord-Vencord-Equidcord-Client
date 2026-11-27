/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { isNonNullish } from "@utils/guards";
import { sleep } from "@utils/misc";
import { Queue } from "@utils/Queue";
import definePlugin, { OptionType } from "@utils/types";
import { ProfileBadge } from "@vencord/discord-types";
import { Constants, FluxDispatcher, RestAPI, UserProfileStore, UserStore, useEffect, useState } from "@webpack/common";
import { type ComponentType, type ReactNode } from "react";

// LYING to the type checker here
const UserFlags = Constants.UserFlags as Record<string, number>;
const badges: Record<string, ProfileBadge> = {
    active_developer: { id: "active_developer", description: "Active Developer", icon: "6bdc42827a38498929a4920da12695d9", link: "https://support-dev.discord.com/hc/en-us/articles/10113997751447" },
    bug_hunter_level_1: { id: "bug_hunter_level_1", description: "Discord Bug Hunter", icon: "2717692c7dca7289b35297368a940dd0", link: "https://support.discord.com/hc/en-us/articles/360046057772-Discord-Bugs" },
    bug_hunter_level_2: { id: "bug_hunter_level_2", description: "Discord Bug Hunter", icon: "848f79194d4be5ff5f81505cbd0ce1e6", link: "https://support.discord.com/hc/en-us/articles/360046057772-Discord-Bugs" },
    certified_moderator: { id: "certified_moderator", description: "Moderator Programs Alumni", icon: "fee1624003e2fee35cb398e125dc479b", link: "https://discord.com/safety" },
    discord_employee: { id: "staff", description: "Discord Staff", icon: "5e74e9b61934fc1f67c65515d1f7e60d", link: "https://discord.com/company" },
    get staff() { return this.discord_employee; },
    hypesquad: { id: "hypesquad", description: "HypeSquad Events", icon: "bf01d1073931f921909045f3a39fd264", link: "https://discord.com/hypesquad" },
    hypesquad_online_house_1: { id: "hypesquad_house_1", description: "HypeSquad Bravery", icon: "8a88d63823d8a71cd5e390baa45efa02", link: "https://discord.com/settings/hypesquad-online" },
    hypesquad_online_house_2: { id: "hypesquad_house_2", description: "HypeSquad Brilliance", icon: "011940fd013da3f7fb926e4a1cd2e618", link: "https://discord.com/settings/hypesquad-online" },
    hypesquad_online_house_3: { id: "hypesquad_house_3", description: "HypeSquad Balance", icon: "3aa41de486fa12454c3761e8e223442e", link: "https://discord.com/settings/hypesquad-online" },
    partner: { id: "partner", description: "Partnered Server Owner", icon: "3f9748e53446a137a052f3454e2de41e", link: "https://discord.com/partners" },
    premium: { id: "premium", description: "Subscriber", icon: "2ba85e8026a8614b640c2837bcdfe21b", link: "https://discord.com/settings/premium" },
    premium_early_supporter: { id: "early_supporter", description: "Early Supporter", icon: "7060786766c9c840eb3019e725d2b358", link: "https://discord.com/settings/premium" },
    verified_developer: { id: "verified_developer", description: "Early Verified Bot Developer", icon: "6df5892e0f35b051f8b61eace34f4967" },
};

const fetching = new Set<string>();
const failedUsers = new Set<string>();
const queue = new Queue(5);

const settings = definePluginSettings({
    autoResolve: {
        type: OptionType.BOOLEAN,
        description: "Automatically resolve unknown <@id> user mentions (e.g. in embeds) without needing to hover",
        default: true
    }
});

interface MentionProps {
    data: {
        userId?: string;
        parsedUserId?: string;
        channelId?: string;
        viewingChannelId?: string;
        content: any;
    };
    parse: (content: any, props: MentionProps["props"]) => ReactNode;
    props: {
        key: string;
        formatInline: boolean;
        noStyleAndInteraction: boolean;
    };
    RoleMention: ComponentType<any>;
    UserMention: ComponentType<any>;
}

async function getUser(id: string) {
    let userObj = UserStore.getUser(id);
    if (userObj)
        return userObj;

    const user: any = await RestAPI.get({ url: Constants.Endpoints.USER(id) }).then(response => {
        FluxDispatcher.dispatch({
            type: "USER_UPDATE",
            user: response.body,
        });

        return response.body;
    });

    // Populate the profile
    await FluxDispatcher.dispatch(
        {
            type: "USER_PROFILE_FETCH_FAILURE",
            userId: id,
        }
    );

    userObj = UserStore.getUser(id);
    if (!userObj) return userObj;

    const fakeBadges: ProfileBadge[] = Object.entries(UserFlags)
        .filter(([_, flag]) => !isNaN(flag) && userObj.hasFlag(flag))
        .map(([key]) => badges[key.toLowerCase()])
        .filter(isNonNullish);
    if (user.premium_type || !user.bot && (user.banner || user.avatar?.startsWith?.("a_")))
        fakeBadges.push(badges.premium);

    // Fill in what we can deduce
    const profile = UserProfileStore.getUserProfile(id);
    if (profile) {
        profile.accentColor = user.accent_color;
        profile.badges = fakeBadges;
        profile.banner = user.banner;
        profile.premiumType = user.premium_type;
    }

    return userObj;
}

function extractUserIdFromContent(content: any): string | undefined {
    if (typeof content === "string") {
        return content.match(/<@!?(\d+)>/)?.[1];
    }
    if (Array.isArray(content)) {
        for (const item of content) {
            if (typeof item === "string") {
                const match = item.match(/<@!?(\d+)>/)?.[1];
                if (match) return match;
            } else if (item && typeof item === "object") {
                const match = extractUserIdFromContent(item.content ?? item.props?.children);
                if (match) return match;
            }
        }
    }
    return undefined;
}

function queueUserFetch(id: string, onResolved: (resolvedId: string) => void) {
    if (!id || fetching.has(id) || failedUsers.has(id)) return;
    if (UserStore.getUser(id)) {
        onResolved(id);
        return;
    }

    fetching.add(id);
    queue.unshift(() =>
        getUser(id)
            .then(() => {
                fetching.delete(id);
                onResolved(id);
            })
            .catch(e => {
                fetching.delete(id);
                if (e?.status === 429) {
                    queue.unshift(() => sleep(e?.body?.retry_after ?? 1000).then(() => queueUserFetch(id, onResolved)));
                } else if (e?.status === 404 || e?.status === 400 || e?.status === 403) {
                    failedUsers.add(id);
                }
            })
            .finally(() => sleep(300))
    );
}

function MentionWrapper({ data, UserMention, RoleMention, parse, props }: MentionProps) {
    const rawId = data.userId ?? data.parsedUserId ?? extractUserIdFromContent(data.content);
    const [resolvedVersion, setResolvedVersion] = useState(0);
    const cachedUser = rawId ? UserStore.getUser(rawId) : undefined;
    const isResolved = Boolean(rawId && cachedUser);

    useEffect(() => {
        if (!settings.store.autoResolve || !rawId || cachedUser) return;
        let cancelled = false;
        queueUserFetch(rawId, () => {
            if (!cancelled) setResolvedVersion(v => v + 1);
        });
        return () => { cancelled = true; };
    }, [rawId, Boolean(cachedUser), resolvedVersion]);

    // Render native UserMention once the user is present in UserStore
    if (isResolved && rawId)
        return (
            <UserMention
                className="mention"
                userId={rawId}
                channelId={data.channelId}
                viewingChannelId={data.viewingChannelId}
                parsedUserId={data.parsedUserId ?? rawId}
                content={parse(data.content, props)}
                inlinePreview={props.noStyleAndInteraction}
                props={props}
                key={props.key}
            />
        );

    // Parses the raw text node array data.content into a ReactNode[]: ["<@userid>"]
    const children = parse(data.content, props);

    return (
        // Discord is deranged and renders unknown user mentions as role mentions
        <RoleMention
            {...data}
            props={props}
            inlinePreview={props.formatInline}
        >
            <span
                onMouseEnter={() => {
                    const id = rawId ?? extractUserIdFromContent(children?.[0]?.props?.children);
                    if (!id) return;
                    queueUserFetch(id, () => setResolvedVersion(v => v + 1));
                }}
            >
                {children}
            </span>
        </RoleMention>
    );
}

export default definePlugin({
    name: "ValidUser",
    description: "Fix mentions for unknown users showing up as '@unknown-user' or '<@id>' (auto-resolves and works on hover)",
    tags: ["Chat", "Utility"],
    authors: [Devs.Ven, Devs.Dolfies],
    searchTerms: ["MentionCacheFix"],
    settings,

    patches: [
        {
            find: 'className:"mention"',
            replacement: {
                // mention = { react: function (data, parse, props) { if (data.userId == null) return RoleMention() else return UserMention()
                match: /react(?=\(\i,\i,\i\).{0,100}return null==.{0,70}\?\(0,\i\.jsx\)\((\i\.\i),.+?jsx\)\((\i\.\i),\{className:"mention")/,
                // react: (...args) => OurWrapper(RoleMention, UserMention, ...args), originalReact: theirFunc
                replace: "react:(...args)=>$self.renderMention($1,$2,...args),originalReact"
            }
        },
        {
            find: "unknownUserMentionPlaceholder:",
            replacement: {
                match: /unknownUserMentionPlaceholder:/g,
                replace: "$&false&&"
            }
        }
    ],

    renderMention(RoleMention, UserMention, data, parse, props) {
        return (
            <ErrorBoundary noop>
                <MentionWrapper
                    key={props.key ?? ("mention" + (data.userId ?? data.parsedUserId ?? ""))}
                    RoleMention={RoleMention}
                    UserMention={UserMention}
                    data={data}
                    parse={parse}
                    props={props}
                />
            </ErrorBoundary>
        );
    },
});
