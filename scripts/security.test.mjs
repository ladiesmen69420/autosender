import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeOrigin, configuredCorsOrigins, isAllowedCorsOrigin,
  publicAppOrigin, readOAuthStateCookie, isValidOAuthState, safeErrorCode,
} from "../artifacts/api-server/src/lib/security.ts";

const source = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("trusted origins are normalized without accepting arbitrary URL paths", () => {
  assert.equal(normalizeOrigin(" https://app.example/ "), "https://app.example");
  for (const invalid of ["*", "null", "https://app.example/path", "https://user:pass@app.example", "https://app.example?x=1", "https://app.example#x", "ftp://app.example", ""]) {
    assert.equal(normalizeOrigin(invalid), null, invalid);
  }
});

test("credentialed CORS only permits configured origins", () => {
  const allowed = configuredCorsOrigins({
    NODE_ENV: "production", APP_ORIGIN: "https://app.example/",
    CORS_ALLOWED_ORIGINS: "https://other.example, *",
    REPLIT_DOMAINS: "preview.example, second.example",
  });
  for (const origin of ["https://app.example", "https://other.example", "https://preview.example", "https://second.example"]) {
    assert.equal(isAllowedCorsOrigin(origin, allowed), true, origin);
  }
  for (const origin of ["https://attacker.example", "https://app.example.attacker.example", "null", "http://localhost:5173", "*"]) {
    assert.equal(isAllowedCorsOrigin(origin, allowed), false, origin);
  }
  assert.equal(isAllowedCorsOrigin(undefined, allowed), true);
});

test("development localhost defaults never leak into production", () => {
  assert.equal(configuredCorsOrigins({NODE_ENV: "development"}).has("http://localhost:5173"), true);
  assert.equal(configuredCorsOrigins({NODE_ENV: "production"}).has("http://localhost:5173"), false);
});

test("OAuth redirects use configured HTTPS origin in production", () => {
  assert.equal(publicAppOrigin({ NODE_ENV: "production" }), null);
  assert.equal(publicAppOrigin({ NODE_ENV: "production", APP_ORIGIN: "http://app.example" }), null);
  assert.equal(publicAppOrigin({ NODE_ENV: "production", APP_ORIGIN: "https://app.example/" }), "https://app.example");
  assert.equal(publicAppOrigin({ NODE_ENV: "development" }), "http://localhost:5173");
});

test("OAuth state requires matching cookie, expiry and correct format", () => {
  const state = "a".repeat(64);
  const cookie = readOAuthStateCookie("other=value; autosender_oauth_state=" + state);
  assert.equal(cookie, state);
  assert.equal(isValidOAuthState(state, cookie, 200, 100), true);
  assert.equal(isValidOAuthState(state, "b".repeat(64), 200, 100), false);
  assert.equal(isValidOAuthState(state, null, 200, 100), false);
  assert.equal(isValidOAuthState(state, cookie, 100, 100), false);
  assert.equal(isValidOAuthState(state, cookie, undefined, 100), false);
  assert.equal(isValidOAuthState([state], cookie, 200, 100), false);
  assert.equal(readOAuthStateCookie("autosender_oauth_state=bad"), null);
  assert.equal(readOAuthStateCookie("autosender_oauth_state="+state+"; autosender_oauth_state="+state), null);
});

test("database errors retain safe codes without exposing sensitive details", () => {
  const err = { message: "private token", params: ["secret"], cause: { code: "42703", message: "private SQL" } };
  assert.equal(safeErrorCode(err), "42703");
  assert.equal(safeErrorCode({ code: "ECONNREFUSED" }), "ECONNREFUSED");
  assert.equal(safeErrorCode({ code: "secret token" }), undefined);
  assert.equal(safeErrorCode(null), undefined);
  const loop = { code: "42P01" }; loop.cause = loop;
  assert.equal(safeErrorCode(loop), "42P01");
});

test("campaign stop checks ownership before touching scheduler (source guard)", () => {
  const stop = source("../artifacts/api-server/src/routes/campaigns.ts").split('router.post("/:id/stop"')[1].split('router.post("/:id/reset-stats"')[0];
  assert.ok(stop.indexOf("eq(campaignsTable.userId, userId)") >= 0);
  assert.ok(stop.indexOf("if (!row)") > stop.indexOf("eq(campaignsTable.userId, userId)"));
  assert.ok(stop.indexOf("stopCampaignSchedule(id)") > stop.indexOf("if (!row)"));
});

test("Node typings manifest and lockfile agree", () => {
  const manifest = JSON.parse(source("../lib/integrations-openai-ai-server/package.json"));
  const lock = source("../pnpm-lock.yaml");
  const importer = lock.split("\n  lib/integrations-openai-ai-server:\n")[1].split("\n  scripts:")[0];
  assert.equal(manifest.devDependencies["@types/node"], "catalog:");
  assert.match(importer, /devDependencies:\n\s+'@types\/node':\n\s+specifier: 'catalog:'\n\s+version: 25\.3\.5/);
  assert.match(lock, /'@types\/node@25\.3\.5':/);
});

test("OAuth tickets use fragments and are not logged (source guard)", () => {
  const backend = source("../artifacts/api-server/src/routes/auth.ts");
  const frontend = source("../artifacts/discord-autosender/src/pages/discord-signin.tsx");
  assert.ok(backend.includes("/discord-signin#token="));
  assert.ok(!backend.includes("/discord-signin?token="));
  assert.ok(frontend.includes("window.location.hash.slice(1)"));
  assert.ok(frontend.includes("window.history.replaceState"));
  assert.ok(!frontend.includes('console.error("Token sign-in error:"'));
});
