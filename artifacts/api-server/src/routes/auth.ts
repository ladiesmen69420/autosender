import { Router } from "express";
import { createClerkClient } from "@clerk/express";
import { randomBytes } from "node:crypto";
import { logger } from "../lib/logger";
import { publicAppOrigin, readOAuthStateCookie, isValidOAuthState, safeErrorCode } from "../lib/security";

const router = Router();
const oauthStates = new Map<string, number>();
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const OAUTH_COOKIE = "autosender_oauth_state";
const OAUTH_COOKIE_PATH = "/api/auth/discord/callback";

function oauthCookieOptions(origin: string) {
  return { httpOnly: true, sameSite: "lax" as const, secure: origin.startsWith("https://"), path: OAUTH_COOKIE_PATH };
}

router.get("/discord", (_req, res) => {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const baseUrl = publicAppOrigin(process.env);
  if (!clientId || !process.env.DISCORD_CLIENT_SECRET || !baseUrl) {
    res.status(503).send(
      "Discord OAuth not configured. Set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and APP_ORIGIN in Replit Secrets, then restart the API server."
    );
    return;
  }

  const redirectUri = `${baseUrl}/api/auth/discord/callback`;
  const state = randomBytes(32).toString("hex");
  oauthStates.set(state, Date.now() + OAUTH_STATE_TTL_MS);
  for (const [savedState, expiresAt] of oauthStates) {
    if (expiresAt <= Date.now()) oauthStates.delete(savedState);
  }
  res.setHeader("Cache-Control", "no-store");
  res.cookie(OAUTH_COOKIE, state, { ...oauthCookieOptions(baseUrl), maxAge: OAUTH_STATE_TTL_MS });
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "identify email",
    state,
  });

  res.redirect(`https://discord.com/oauth2/authorize?${params}`);
});

router.get("/discord/callback", async (req, res) => {
  const { code, error, state } = req.query;
  const baseUrl = publicAppOrigin(process.env);
  if (!baseUrl) { res.status(503).json({ error: "OAuth origin is not configured" }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");

  const savedExpiry = typeof state === "string" ? oauthStates.get(state) : undefined;
  if (!isValidOAuthState(state, readOAuthStateCookie(req.headers.cookie), savedExpiry, Date.now())) {
    res.redirect(`${baseUrl}/?auth_error=invalid_state`);
    return;
  }
  oauthStates.delete(state);
  res.clearCookie(OAUTH_COOKIE, oauthCookieOptions(baseUrl));

  if (error || typeof code !== "string" || !code) {
    res.redirect(`${baseUrl}/?auth_error=cancelled`);
    return;
  }

  try {
    const clientId = process.env.DISCORD_CLIENT_ID;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new Error("Discord OAuth credentials are missing");

    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: `${baseUrl}/api/auth/discord/callback`,
      }),
    });

    if (!tokenRes.ok) throw new Error("Discord OAuth token exchange failed");
    const tokenData = await tokenRes.json() as { access_token?: string };
    if (!tokenData.access_token) throw new Error("No access token from Discord");

    const userRes = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userRes.ok) throw new Error("Failed to verify Discord identity");
    const discordUser = await userRes.json() as {
      id: string; username: string; email?: string; verified?: boolean; discriminator?: string;
    };

    if (!discordUser.id || !discordUser.email || discordUser.verified !== true) {
      throw new Error("Discord returned an unverified or incomplete identity");
    }

    const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });

    let clerkUser;

    const found = await clerk.users.getUserList({ emailAddress: [discordUser.email] });
    const discordExternalId = `discord_${discordUser.id}`;
    clerkUser = found.data.find(user => user.externalId === discordExternalId);
    // A verified Discord email alone must not grant access to an unrelated
    // pre-existing Clerk account. Such accounts need an explicit linking flow.
    if (!clerkUser && found.data.length > 0) {
      res.redirect(`${baseUrl}/?auth_error=account_link_required`);
      return;
    }

    if (!clerkUser) {
      const createParams: Parameters<typeof clerk.users.createUser>[0] = {
        externalId: `discord_${discordUser.id}`,
        firstName: discordUser.username,
        skipPasswordRequirement: true,
      };
      createParams.emailAddress = [discordUser.email];
      createParams.skipPasswordRequirement = true;
      clerkUser = await clerk.users.createUser(createParams);
    }

    const signInToken = await clerk.signInTokens.createSignInToken({
      userId: clerkUser.id,
      expiresInSeconds: 300,
    });

    // A URL fragment is not sent in HTTP request URLs or the Referer header.
    res.redirect(`${baseUrl}/discord-signin#token=${encodeURIComponent(signInToken.token)}`);
  } catch (err) {
    logger.error({ code: safeErrorCode(err) }, "Discord OAuth error");
    res.redirect(`${baseUrl}/?auth_error=failed`);
  }
});

export default router;
