const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const DRIVE_SCOPE = "openid email https://www.googleapis.com/auth/drive.appdata";

const STATE_TTL_MS = 10 * 60 * 1000;
const TICKET_TTL_MS = 60 * 1000;
const MAX_LOCAL_USED_JTIS = 2000;
const MAX_JSON_BODY_BYTES = 16 * 1024;
const UPSTREAM_TIMEOUT_MS = 8000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_RATE_BUCKETS = 4000;
const ROUTE_RATE_LIMITS = {
  "/v1/google/start": 30,
  "/v1/google/token": 30,
  "/v1/google/refresh": 60,
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function logEvent(level, event, details = {}) {
  try {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      service: "novium-auth-broker",
      level,
      event,
      ...details,
    });
    if (level === "error") console.error(line);
    else console.warn(line);
  } catch {
    // Ignore logging failures in constrained runtimes.
  }
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input) {
  if (typeof input !== "string" || !input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input + "=".repeat((4 - (input.length % 4)) % 4);
  const std = padded.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const binary = atob(std);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function randomBase64Url(byteLen) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

export async function sha256Base64Url(input) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToBase64Url(new Uint8Array(digest));
}

async function importAesKey(secretB64) {
  const raw = base64UrlToBytes(String(secretB64 || "").trim());
  if (!raw || raw.length < 32) {
    throw new Error("BROKER_SIGNING_KEY must be at least 32 bytes base64url");
  }
  const keyMaterial = raw.length === 32 ? raw : new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  return crypto.subtle.importKey("raw", keyMaterial, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function sealJson(payload, secretB64) {
  const key = await importAesKey(secretB64);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext));
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return bytesToBase64Url(combined);
}

export async function openJson(token, secretB64) {
  const combined = base64UrlToBytes(token);
  if (!combined || combined.length <= 28) return null;
  try {
    const key = await importAesKey(secretB64);
    const iv = combined.subarray(0, 12);
    const ciphertext = combined.subarray(12);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    const parsed = JSON.parse(decoder.decode(plaintext));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function openJsonWithKeyRing(token, env) {
  const keys = [String(env?.BROKER_SIGNING_KEY || "").trim()];
  const prevRaw = String(env?.BROKER_SIGNING_KEYS_PREVIOUS || "").trim();
  if (prevRaw) {
    for (const part of prevRaw.split(",")) {
      const k = part.trim();
      if (k && !keys.includes(k)) keys.push(k);
    }
  }
  for (const key of keys) {
    if (!key) continue;
    const parsed = await openJson(token, key);
    if (parsed) return parsed;
  }
  return null;
}

export function validateLoopbackRedirect(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:") return null;
  if (parsed.hostname !== "127.0.0.1") return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (!/^\d{4,5}$/.test(parsed.port)) return null;
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "/callback") return null;
  return `http://127.0.0.1:${port}${parsed.pathname === "/callback" ? "/callback" : ""}`;
}

function isSafeToken(value, minLen, maxLen) {
  return (
    typeof value === "string" &&
    value.length >= minLen &&
    value.length <= maxLen &&
    /^[A-Za-z0-9._~-]+$/.test(value)
  );
}

export function extractEmailFromIdToken(idToken, expectedClientId = "", nowMs = Date.now()) {
  if (typeof idToken !== "string") return "";
  const parts = idToken.split(".");
  if (parts.length < 2) return "";
  const bytes = base64UrlToBytes(parts[1]);
  if (!bytes) return "";
  try {
    const payload = JSON.parse(decoder.decode(bytes));
    if (!payload || typeof payload !== "object") return "";
    const iss = typeof payload.iss === "string" ? payload.iss.trim() : "";
    if (iss && iss !== "https://accounts.google.com" && iss !== "accounts.google.com") {
      return "";
    }
    const expectedAud = String(expectedClientId || "").trim();
    if (expectedAud && typeof payload.aud === "string" && payload.aud.trim() !== expectedAud) {
      return "";
    }
    if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
      if (payload.exp * 1000 < nowMs - 60_000) return "";
    }
    if (payload.email_verified === false) return "";
    return typeof payload.email === "string" ? payload.email.trim() : "";
  } catch {
    return "";
  }
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      ...extraHeaders,
    },
  });
}

function sanitizeErrorCode(raw, fallback) {
  const s = typeof raw === "string" ? raw.trim() : "";
  return /^[a-z0-9_.-]{1,64}$/i.test(s) ? s : fallback;
}

function sanitizeErrorDescription(raw, fallback) {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.length > 180 ? `${cleaned.slice(0, 177)}...` : cleaned;
}

async function readJsonBody(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const declaredLen = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return { status: 413, body: null };
  }
  let rawBytes;
  if (request.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {}
          return { status: 413, body: null };
        }
        chunks.push(value);
      }
    } catch {
      return { status: 400, body: null };
    }
    rawBytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      rawBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    let rawText = "";
    try {
      rawText = await request.text();
    } catch {
      return { status: 400, body: null };
    }
    rawBytes = encoder.encode(rawText);
    if (rawBytes.byteLength > maxBytes) {
      return { status: 413, body: null };
    }
  }
  try {
    const parsed = JSON.parse(decoder.decode(rawBytes));
    return { status: 200, body: parsed && typeof parsed === "object" ? parsed : null };
  } catch {
    return { status: 400, body: null };
  }
}

function fetchWithTimeout(fetchImpl, url, init = {}) {
  const timeoutSignal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
      : undefined;
  return fetchImpl(url, timeoutSignal ? { ...init, signal: timeoutSignal } : init);
}

function redirectResponse(location) {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function isEnvConfigured(env) {
  return Boolean(
    env?.GOOGLE_CLIENT_ID?.trim() &&
      env?.GOOGLE_CLIENT_SECRET?.trim() &&
      env?.BROKER_SIGNING_KEY?.trim()
  );
}

export function createBrokerHandler({
  fetchImpl = fetch,
  nowFn = () => Date.now(),
  rateLimits = ROUTE_RATE_LIMITS,
} = {}) {
  const usedJtis = new Map();
  const rateBuckets = new Map();

  function clientIpKey(request) {
    const cfIp = request.headers.get("cf-connecting-ip");
    if (cfIp && cfIp.trim()) return cfIp.trim();
    const xff = request.headers.get("x-forwarded-for");
    if (xff && xff.trim()) return xff.split(",")[0].trim();
    return "unknown";
  }

  async function checkRateLimit(request, path, env, now) {
    const limit = rateLimits?.[path];
    if (!limit || limit <= 0) return { allowed: true, retryAfterSec: 0 };
    const ip = clientIpKey(request);
    if (env?.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
      try {
        const res = await env.RATE_LIMITER.limit({ key: `${path}:${ip}` });
        if (res && res.success === false) {
          return { allowed: false, retryAfterSec: 60 };
        }
      } catch {
        // Fall through to local sliding-window limiter.
      }
    }
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      for (const [k, entry] of rateBuckets) {
        if (now - entry.windowStart >= RATE_WINDOW_MS) rateBuckets.delete(k);
      }
    }
    const key = `${path}:${ip}`;
    let entry = rateBuckets.get(key);
    if (!entry || now - entry.windowStart >= RATE_WINDOW_MS) {
      entry = { windowStart: now, count: 0 };
    }
    entry.count += 1;
    rateBuckets.set(key, entry);
    if (entry.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.windowStart + RATE_WINDOW_MS - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  function pruneLocalUsed(now) {
    for (const [jti, exp] of usedJtis) {
      if (exp <= now) usedJtis.delete(jti);
    }
    while (usedJtis.size > MAX_LOCAL_USED_JTIS) {
      const oldest = usedJtis.keys().next().value;
      if (oldest === undefined) break;
      usedJtis.delete(oldest);
    }
  }

  async function markTicketUsed(jti, exp, env, now) {
    pruneLocalUsed(now);
    if (usedJtis.has(jti)) return false;
    if (env?.USED_TICKETS && typeof env.USED_TICKETS.get === "function") {
      const existing = await env.USED_TICKETS.get(`t:${jti}`);
      if (existing) return false;
      const ttlSeconds = Math.max(60, Math.ceil((exp - now) / 1000) + 15);
      await env.USED_TICKETS.put(`t:${jti}`, "1", { expirationTtl: ttlSeconds });
    }
    usedJtis.set(jti, exp);
    return true;
  }

  return async function handleRequest(request, env = {}) {
    const reqId = randomBase64Url(8);
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === "GET" && path === "/health") {
      return jsonResponse({
        ok: true,
        service: "novium-auth-broker",
        configured: isEnvConfigured(env),
      });
    }

    if (!isEnvConfigured(env)) {
      return jsonResponse(
        { error: "broker_not_configured", error_description: "Auth broker secrets are not configured." },
        503
      );
    }

    const rate = await checkRateLimit(request, path, env, nowFn());
    if (!rate.allowed) {
      logEvent("warn", "rate_limited", { reqId, path });
      return jsonResponse(
        { error: "rate_limited", error_description: "Too many sign-in requests. Please wait a moment and try again." },
        429,
        { "Retry-After": String(rate.retryAfterSec) }
      );
    }

    if (method === "GET" && path === "/v1/google/start") {
      const redirectUri = validateLoopbackRedirect(url.searchParams.get("redirect_uri") || "");
      const state = (url.searchParams.get("state") || "").trim();
      const codeChallenge = (url.searchParams.get("code_challenge") || "").trim();
      const challengeMethod = (url.searchParams.get("code_challenge_method") || "S256").trim();

      if (!redirectUri) {
        return jsonResponse(
          { error: "invalid_redirect_uri", error_description: "redirect_uri must be a local 127.0.0.1 loopback URL." },
          400
        );
      }
      if (!isSafeToken(state, 16, 128)) {
        return jsonResponse({ error: "invalid_state", error_description: "state parameter is missing or malformed." }, 400);
      }
      if (!isSafeToken(codeChallenge, 43, 128) || challengeMethod !== "S256") {
        return jsonResponse(
          { error: "invalid_pkce", error_description: "S256 code_challenge is required." },
          400
        );
      }

      const googleVerifier = randomBase64Url(48);
      const googleChallenge = await sha256Base64Url(googleVerifier);
      const brokerCallbackUri = `${url.origin}/v1/google/callback`;
      const sealedState = await sealJson(
        {
          redirect_uri: redirectUri,
          state,
          code_challenge: codeChallenge,
          google_verifier: googleVerifier,
          exp: nowFn() + STATE_TTL_MS,
        },
        env.BROKER_SIGNING_KEY
      );

      const authUrl = new URL(GOOGLE_AUTH_URL);
      authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID.trim());
      authUrl.searchParams.set("redirect_uri", brokerCallbackUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", DRIVE_SCOPE);
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent");
      authUrl.searchParams.set("include_granted_scopes", "true");
      authUrl.searchParams.set("code_challenge", googleChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", sealedState);

      return redirectResponse(authUrl.toString());
    }

    if (method === "GET" && path === "/v1/google/callback") {
      const sealedState = (url.searchParams.get("state") || "").trim();
      const statePayload = await openJsonWithKeyRing(sealedState, env);
      if (!statePayload) {
        logEvent("warn", "invalid_state", { reqId, path });
        return jsonResponse({ error: "invalid_state", error_description: "Sign-in state could not be verified." }, 400);
      }
      const redirectUri = validateLoopbackRedirect(statePayload.redirect_uri);
      if (!redirectUri || typeof statePayload.state !== "string") {
        return jsonResponse({ error: "invalid_state", error_description: "Malformed loopback redirect state." }, 400);
      }
      if (typeof statePayload.exp !== "number" || nowFn() > statePayload.exp) {
        const dest = new URL(redirectUri);
        dest.searchParams.set("error", "state_expired");
        dest.searchParams.set("error_description", "Sign-in session expired. Try again.");
        dest.searchParams.set("state", statePayload.state);
        return redirectResponse(dest.toString());
      }

      const googleError = (url.searchParams.get("error") || "").trim();
      if (googleError) {
        const dest = new URL(redirectUri);
        dest.searchParams.set("error", googleError);
        const desc = (url.searchParams.get("error_description") || "").trim();
        if (desc) dest.searchParams.set("error_description", desc);
        dest.searchParams.set("state", statePayload.state);
        return redirectResponse(dest.toString());
      }

      const code = (url.searchParams.get("code") || "").trim();
      if (!code) {
        const dest = new URL(redirectUri);
        dest.searchParams.set("error", "missing_code");
        dest.searchParams.set("error_description", "Google did not return an authorization code.");
        dest.searchParams.set("state", statePayload.state);
        return redirectResponse(dest.toString());
      }

      const brokerCallbackUri = `${url.origin}/v1/google/callback`;
      const form = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID.trim(),
        client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
        code,
        code_verifier: String(statePayload.google_verifier || ""),
        grant_type: "authorization_code",
        redirect_uri: brokerCallbackUri,
      });

      let tokenRes;
      try {
        tokenRes = await fetchWithTimeout(fetchImpl, GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
      } catch (err) {
        logEvent("error", "google_token_exchange_error", {
          reqId,
          reason: err?.name || "fetch_error",
        });
        const dest = new URL(redirectUri);
        dest.searchParams.set("error", "upstream_unavailable");
        dest.searchParams.set(
          "error_description",
          "Could not reach Google token service. Please try again."
        );
        dest.searchParams.set("state", statePayload.state);
        return redirectResponse(dest.toString());
      }
      const tokenBody = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenBody?.access_token) {
        logEvent("warn", "google_token_exchange_rejected", {
          reqId,
          status: tokenRes.status,
          error: sanitizeErrorCode(tokenBody?.error, "token_exchange_failed"),
        });
        const dest = new URL(redirectUri);
        dest.searchParams.set("error", sanitizeErrorCode(tokenBody?.error, "token_exchange_failed"));
        dest.searchParams.set(
          "error_description",
          sanitizeErrorDescription(
            tokenBody?.error_description,
            "Could not complete Google token exchange."
          )
        );
        dest.searchParams.set("state", statePayload.state);
        return redirectResponse(dest.toString());
      }

      const now = nowFn();
      let email = extractEmailFromIdToken(tokenBody.id_token, env.GOOGLE_CLIENT_ID, now);
      if (!email) {
        try {
          const uiRes = await fetchWithTimeout(fetchImpl, GOOGLE_USERINFO_URL, {
            headers: { Authorization: `Bearer ${tokenBody.access_token}` },
          });
          if (uiRes.ok) {
            const uiBody = await uiRes.json().catch(() => ({}));
            if (typeof uiBody?.email === "string") email = uiBody.email.trim();
          }
        } catch {
          // Non-fatal; desktop falls back cleanly.
        }
      }

      const ticket = await sealJson(
        {
          jti: randomBase64Url(16),
          access_token: String(tokenBody.access_token),
          refresh_token: typeof tokenBody.refresh_token === "string" ? tokenBody.refresh_token : "",
          expires_in: Number(tokenBody.expires_in) || 3600,
          email,
          code_challenge: statePayload.code_challenge,
          exp: now + TICKET_TTL_MS,
        },
        env.BROKER_SIGNING_KEY
      );

      const dest = new URL(redirectUri);
      dest.searchParams.set("ticket", ticket);
      dest.searchParams.set("state", statePayload.state);
      return redirectResponse(dest.toString());
    }

    if (method === "POST" && path === "/v1/google/token") {
      const parsed = await readJsonBody(request);
      if (parsed.status === 413) {
        return jsonResponse(
          { error: "payload_too_large", error_description: "Request body exceeds size limit." },
          413
        );
      }
      const body = parsed.body;
      const ticket = typeof body?.ticket === "string" ? body.ticket.trim() : "";
      const codeVerifier = typeof body?.code_verifier === "string" ? body.code_verifier.trim() : "";
      if (!ticket || !isSafeToken(codeVerifier, 43, 128)) {
        return jsonResponse(
          { error: "invalid_request", error_description: "ticket and code_verifier are required." },
          400
        );
      }

      const payload = await openJsonWithKeyRing(ticket, env);
      if (!payload) {
        logEvent("warn", "invalid_ticket", { reqId });
        return jsonResponse({ error: "invalid_ticket", error_description: "Exchange ticket is invalid." }, 400);
      }
      const now = nowFn();
      if (typeof payload.exp !== "number" || now > payload.exp) {
        return jsonResponse({ error: "ticket_expired", error_description: "Exchange ticket expired. Try again." }, 400);
      }

      const computedChallenge = await sha256Base64Url(codeVerifier);
      if (!constantTimeEqual(computedChallenge, String(payload.code_challenge || ""))) {
        logEvent("warn", "pkce_mismatch", { reqId });
        return jsonResponse({ error: "pkce_mismatch", error_description: "PKCE verification failed." }, 400);
      }

      const fresh = await markTicketUsed(String(payload.jti || ""), payload.exp, env, now);
      if (!fresh) {
        logEvent("warn", "ticket_replayed", { reqId });
        return jsonResponse({ error: "ticket_replayed", error_description: "Exchange ticket was already used." }, 400);
      }

      return jsonResponse({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token || "",
        expires_in: Number(payload.expires_in) || 3600,
        email: payload.email || "",
      });
    }

    if (method === "POST" && path === "/v1/google/refresh") {
      const parsed = await readJsonBody(request);
      if (parsed.status === 413) {
        return jsonResponse(
          { error: "payload_too_large", error_description: "Request body exceeds size limit." },
          413
        );
      }
      const body = parsed.body;
      const refreshToken = typeof body?.refresh_token === "string" ? body.refresh_token.trim() : "";
      if (!refreshToken || refreshToken.length > 2048) {
        return jsonResponse(
          { error: "invalid_request", error_description: "refresh_token is required." },
          400
        );
      }

      const form = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID.trim(),
        client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      });

      let tokenRes;
      try {
        tokenRes = await fetchWithTimeout(fetchImpl, GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
      } catch (err) {
        logEvent("error", "google_refresh_error", {
          reqId,
          reason: err?.name || "fetch_error",
        });
        return jsonResponse(
          {
            error: "upstream_unavailable",
            error_description: "Could not reach Google token service. Please try again.",
          },
          502
        );
      }
      const tokenBody = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenBody?.access_token) {
        const status = tokenRes.status >= 400 && tokenRes.status < 500 ? tokenRes.status : 502;
        return jsonResponse(
          {
            error: sanitizeErrorCode(tokenBody?.error, "refresh_failed"),
            error_description: sanitizeErrorDescription(
              tokenBody?.error_description,
              "Token refresh failed."
            ),
          },
          status
        );
      }

      const out = {
        access_token: String(tokenBody.access_token),
        expires_in: Number(tokenBody.expires_in) || 3600,
      };
      if (typeof tokenBody.refresh_token === "string" && tokenBody.refresh_token.trim()) {
        out.refresh_token = tokenBody.refresh_token.trim();
      }
      return jsonResponse(out);
    }

    const allowedMethods = {
      "/health": "GET",
      "/v1/google/start": "GET",
      "/v1/google/callback": "GET",
      "/v1/google/token": "POST",
      "/v1/google/refresh": "POST",
    };
    if (Object.prototype.hasOwnProperty.call(allowedMethods, path)) {
      return jsonResponse(
        { error: "method_not_allowed", error_description: `Use ${allowedMethods[path]} for ${path}.` },
        405,
        { Allow: allowedMethods[path] }
      );
    }

    return jsonResponse({ error: "not_found", error_description: "Unknown route." }, 404);
  };
}

const defaultHandler = createBrokerHandler();

export default {
  async fetch(request, env) {
    return defaultHandler(request, env);
  },
};
