type Environment = Record<string, string | undefined>;

export function normalizeOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") ||
        url.username || url.password || url.pathname !== "/" ||
        url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

export function configuredCorsOrigins(env: Environment): Set<string> {
  const candidates = [
    ...(env.CORS_ALLOWED_ORIGINS ?? "").split(","),
    env.APP_ORIGIN,
    env.REPLIT_DEV_DOMAIN ? `https://${env.REPLIT_DEV_DOMAIN}` : undefined,
    ...(env.REPLIT_DOMAINS ?? "").split(",").filter(Boolean).map(domain => `https://${domain.trim()}`),
    ...(env.NODE_ENV !== "production" ? ["http://localhost:5173", "http://127.0.0.1:5173"] : []),
  ];
  return new Set(candidates.map(normalizeOrigin).filter((origin): origin is string => origin !== null));
}

export function isAllowedCorsOrigin(origin: string | undefined, allowed: ReadonlySet<string>): boolean {
  return origin === undefined || allowed.has(origin);
}

export function publicAppOrigin(env: Environment): string | null {
  const candidate = env.APP_ORIGIN ||
    (env.REPLIT_DEV_DOMAIN ? `https://${env.REPLIT_DEV_DOMAIN}` : undefined) ||
    (env.NODE_ENV !== "production" ? "http://localhost:5173" : undefined);
  const origin = normalizeOrigin(candidate);
  if (env.NODE_ENV === "production" && !origin?.startsWith("https://")) return null;
  return origin;
}

export function readOAuthStateCookie(cookieHeader: string | undefined): string | null {
  const matches = (cookieHeader ?? "").split(";").map(part => part.trim())
    .filter(part => part.startsWith("autosender_oauth_state="))
    .map(part => part.slice("autosender_oauth_state=".length));
  return matches.length === 1 && /^[a-f0-9]{64}$/.test(matches[0]) ? matches[0] : null;
}

export function isValidOAuthState(state: unknown, cookie: string | null, expiresAt: number | undefined, now: number): state is string {
  return typeof state === "string" && /^[a-f0-9]{64}$/.test(state) &&
    state === cookie && typeof expiresAt === "number" && expiresAt > now;
}

// Only retain a bounded code. Error messages and SQL parameters may contain credentials.
export function safeErrorCode(error: unknown): string | undefined {
  let current = error;
  const seen = new Set<object>();
  let code: string | undefined;
  for (let depth = 0; depth < 8; depth++) {
    if (!current || typeof current !== "object" || seen.has(current)) break;
    seen.add(current);
    const candidate = (current as { code?: unknown; cause?: unknown }).code;
    if (typeof candidate === "string" && /^(?:[0-9A-Z]{5}|E[A-Z_]{2,24})$/.test(candidate)) code = candidate;
    current = (current as { cause?: unknown }).cause;
  }
  return code;
}
