import test from "node:test";
import assert from "node:assert/strict";
import {
  createBrokerHandler,
  extractEmailFromIdToken,
  sealJson,
  sha256Base64Url,
  validateLoopbackRedirect,
} from "../src/index.js";

const TEST_SIGNING_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";
const TEST_ENV = {
  GOOGLE_CLIENT_ID: "123456-web.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-only-for-unit-tests",
  BROKER_SIGNING_KEY: TEST_SIGNING_KEY,
};

function makeFakeJwt(payload) {
  const b64 = Buffer.from(JSON.stringify(payload))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `eyJhbGciOiJSUzI1NiJ9.${b64}.sig`;
}

test("validateLoopbackRedirect accepts safe 127.0.0.1 loopback URIs and rejects unsafe ones", () => {
  assert.equal(validateLoopbackRedirect("http://127.0.0.1:43210/callback"), "http://127.0.0.1:43210/callback");
  assert.equal(validateLoopbackRedirect("http://127.0.0.1:43210"), "http://127.0.0.1:43210");
  assert.equal(validateLoopbackRedirect("https://evil.example/callback"), null);
  assert.equal(validateLoopbackRedirect("http://127.0.0.2:43210/callback"), null);
  assert.equal(validateLoopbackRedirect("http://127.0.0.1:80/callback"), null);
  assert.equal(validateLoopbackRedirect("http://127.0.0.1:43210/callback?x=1"), null);
  assert.equal(validateLoopbackRedirect("http://user:pass@127.0.0.1:43210/callback"), null);
});

test("GET /health reports configuration status", async () => {
  const handler = createBrokerHandler();
  const okRes = await handler(new Request("https://auth.novium.test/health"), TEST_ENV);
  assert.equal(okRes.status, 200);
  assert.deepEqual(await okRes.json(), { ok: true, service: "novium-auth-broker", configured: true });

  const uncfgRes = await handler(new Request("https://auth.novium.test/health"), {});
  assert.equal(uncfgRes.status, 200);
  assert.deepEqual(await uncfgRes.json(), { ok: true, service: "novium-auth-broker", configured: false });
});

test("full start -> callback -> token -> refresh flow with PKCE and single-use ticket", async () => {
  let now = 1_770_000_000_000;
  let capturedGoogleCodeVerifier = "";
  const fetchImpl = async (url, init = {}) => {
    if (String(url) === "https://oauth2.googleapis.com/token") {
      const form = new URLSearchParams(String(init.body || ""));
      assert.equal(form.get("client_id"), TEST_ENV.GOOGLE_CLIENT_ID);
      assert.equal(form.get("client_secret"), TEST_ENV.GOOGLE_CLIENT_SECRET);
      if (form.get("grant_type") === "authorization_code") {
        capturedGoogleCodeVerifier = form.get("code_verifier") || "";
        assert.equal(form.get("code"), "google-auth-code-1");
        assert.equal(form.get("redirect_uri"), "https://auth.novium.test/v1/google/callback");
        return new Response(
          JSON.stringify({
            access_token: "ya29.fresh-access",
            refresh_token: "1//refresh-token-1",
            expires_in: 3600,
            id_token: makeFakeJwt({
              iss: "https://accounts.google.com",
              aud: TEST_ENV.GOOGLE_CLIENT_ID,
              exp: Math.floor(now / 1000) + 3600,
              email_verified: true,
              email: "player@gmail.com",
            }),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (form.get("grant_type") === "refresh_token") {
        assert.equal(form.get("refresh_token"), "1//refresh-token-1");
        return new Response(
          JSON.stringify({ access_token: "ya29.refreshed-access", expires_in: 3599 }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const handler = createBrokerHandler({ fetchImpl, nowFn: () => now });
  const appVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-app-verifier-1234";
  const appChallenge = await sha256Base64Url(appVerifier);
  const appState = "state-token-abcdefghijklmnop";

  // 1. Start
  const startUrl = new URL("https://auth.novium.test/v1/google/start");
  startUrl.searchParams.set("redirect_uri", "http://127.0.0.1:45123/callback");
  startUrl.searchParams.set("state", appState);
  startUrl.searchParams.set("code_challenge", appChallenge);
  startUrl.searchParams.set("code_challenge_method", "S256");

  const startRes = await handler(new Request(startUrl), TEST_ENV);
  assert.equal(startRes.status, 302);
  const googleAuthUrl = new URL(startRes.headers.get("location"));
  assert.equal(googleAuthUrl.origin, "https://accounts.google.com");
  assert.equal(googleAuthUrl.searchParams.get("client_id"), TEST_ENV.GOOGLE_CLIENT_ID);
  assert.equal(googleAuthUrl.searchParams.get("code_challenge_method"), "S256");
  const googleChallenge = googleAuthUrl.searchParams.get("code_challenge");
  const sealedState = googleAuthUrl.searchParams.get("state");

  // 2. Callback from Google
  const cbUrl = new URL("https://auth.novium.test/v1/google/callback");
  cbUrl.searchParams.set("code", "google-auth-code-1");
  cbUrl.searchParams.set("state", sealedState);
  const cbRes = await handler(new Request(cbUrl), TEST_ENV);
  assert.equal(cbRes.status, 302);
  assert.equal(await sha256Base64Url(capturedGoogleCodeVerifier), googleChallenge);

  const loopbackDest = new URL(cbRes.headers.get("location"));
  assert.equal(loopbackDest.origin, "http://127.0.0.1:45123");
  assert.equal(loopbackDest.pathname, "/callback");
  assert.equal(loopbackDest.searchParams.get("state"), appState);
  const ticket = loopbackDest.searchParams.get("ticket");
  assert.ok(ticket && ticket.length > 40);

  // 3a. Wrong PKCE verifier is rejected
  const badPkceRes = await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket, code_verifier: "wrong-verifier-000000000000000000000000000000000000000000" }),
    }),
    TEST_ENV
  );
  assert.equal(badPkceRes.status, 400);
  assert.equal((await badPkceRes.json()).error, "pkce_mismatch");

  // 3b. Valid PKCE verifier succeeds once
  const tokenRes = await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket, code_verifier: appVerifier }),
    }),
    TEST_ENV
  );
  assert.equal(tokenRes.status, 200);
  assert.deepEqual(await tokenRes.json(), {
    access_token: "ya29.fresh-access",
    refresh_token: "1//refresh-token-1",
    expires_in: 3600,
    email: "player@gmail.com",
  });

  // 3c. Replaying the same ticket fails
  const replayRes = await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket, code_verifier: appVerifier }),
    }),
    TEST_ENV
  );
  assert.equal(replayRes.status, 400);
  assert.equal((await replayRes.json()).error, "ticket_replayed");

  // 4. Refresh
  const refreshRes = await handler(
    new Request("https://auth.novium.test/v1/google/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: "1//refresh-token-1" }),
    }),
    TEST_ENV
  );
  assert.equal(refreshRes.status, 200);
  assert.deepEqual(await refreshRes.json(), {
    access_token: "ya29.refreshed-access",
    expires_in: 3599,
  });
});

test("expired ticket and Google access_denied are handled cleanly", async () => {
  let now = 1_770_000_000_000;
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({ access_token: "ya29.x", refresh_token: "1//r", expires_in: 3600 }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  const handler = createBrokerHandler({ fetchImpl, nowFn: () => now });
  const verifier = "verifier-123456789012345678901234567890123456789012345";
  const challenge = await sha256Base64Url(verifier);

  const startUrl = new URL("https://auth.novium.test/v1/google/start");
  startUrl.searchParams.set("redirect_uri", "http://127.0.0.1:41000/callback");
  startUrl.searchParams.set("state", "state-1234567890123456");
  startUrl.searchParams.set("code_challenge", challenge);
  const startRes = await handler(new Request(startUrl), TEST_ENV);
  const sealedState = new URL(startRes.headers.get("location")).searchParams.get("state");

  // Denied callback forwards cleanly to loopback
  const denyUrl = new URL("https://auth.novium.test/v1/google/callback");
  denyUrl.searchParams.set("error", "access_denied");
  denyUrl.searchParams.set("state", sealedState);
  const denyRes = await handler(new Request(denyUrl), TEST_ENV);
  assert.equal(denyRes.status, 302);
  const denyDest = new URL(denyRes.headers.get("location"));
  assert.equal(denyDest.searchParams.get("error"), "access_denied");
  assert.equal(denyDest.searchParams.get("state"), "state-1234567890123456");

  // Normal callback, then advance clock past 60s ticket TTL
  const cbUrl = new URL("https://auth.novium.test/v1/google/callback");
  cbUrl.searchParams.set("code", "code-2");
  cbUrl.searchParams.set("state", sealedState);
  const cbRes = await handler(new Request(cbUrl), TEST_ENV);
  const ticket = new URL(cbRes.headers.get("location")).searchParams.get("ticket");

  now += 61_000;
  const expiredRes = await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket, code_verifier: verifier }),
    }),
    TEST_ENV
  );
  assert.equal(expiredRes.status, 400);
  assert.equal((await expiredRes.json()).error, "ticket_expired");
});

test("rejects oversized JSON payloads, wrong HTTP methods, and handles upstream network errors cleanly", async () => {
  const failingFetch = async () => {
    throw new Error("socket hang up");
  };
  const handler = createBrokerHandler({ fetchImpl: failingFetch, nowFn: () => 1_770_000_000_000 });

  // Wrong HTTP method -> 405 with Allow header
  const wrongMethodRes = await handler(
    new Request("https://auth.novium.test/v1/google/token", { method: "GET" }),
    TEST_ENV
  );
  assert.equal(wrongMethodRes.status, 405);
  assert.equal(wrongMethodRes.headers.get("allow"), "POST");
  assert.equal(wrongMethodRes.headers.get("referrer-policy"), "no-referrer");

  // Oversized POST body -> 413
  const oversized = JSON.stringify({ refresh_token: "a".repeat(20_000) });
  const largeRes = await handler(
    new Request("https://auth.novium.test/v1/google/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversized,
    }),
    TEST_ENV
  );
  assert.equal(largeRes.status, 413);
  assert.equal((await largeRes.json()).error, "payload_too_large");

  // Upstream network failure on /refresh -> clean 502 JSON
  const refreshFailRes = await handler(
    new Request("https://auth.novium.test/v1/google/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: "1//valid-token" }),
    }),
    TEST_ENV
  );
  assert.equal(refreshFailRes.status, 502);
  assert.equal((await refreshFailRes.json()).error, "upstream_unavailable");

  // Upstream network failure on /callback -> clean loopback error redirect
  const verifier = "verifier-123456789012345678901234567890123456789012345";
  const challenge = await sha256Base64Url(verifier);
  const startUrl = new URL("https://auth.novium.test/v1/google/start");
  startUrl.searchParams.set("redirect_uri", "http://127.0.0.1:41001/callback");
  startUrl.searchParams.set("state", "state-9999999999999999");
  startUrl.searchParams.set("code_challenge", challenge);
  const startRes = await handler(new Request(startUrl), TEST_ENV);
  const sealedState = new URL(startRes.headers.get("location")).searchParams.get("state");

  const cbUrl = new URL("https://auth.novium.test/v1/google/callback");
  cbUrl.searchParams.set("code", "code-fail");
  cbUrl.searchParams.set("state", sealedState);
  const cbRes = await handler(new Request(cbUrl), TEST_ENV);
  assert.equal(cbRes.status, 302);
  const dest = new URL(cbRes.headers.get("location"));
  assert.equal(dest.searchParams.get("error"), "upstream_unavailable");
  assert.equal(dest.searchParams.get("state"), "state-9999999999999999");
});

test("enforces per-IP rate limiting, id_token claim verification, and signing key rotation", async () => {
  const now = 1_770_000_000_000;
  // id_token claim validation
  assert.equal(
    extractEmailFromIdToken(
      makeFakeJwt({
        iss: "https://accounts.google.com",
        aud: TEST_ENV.GOOGLE_CLIENT_ID,
        exp: Math.floor(now / 1000) + 300,
        email_verified: true,
        email: "ok@gmail.com",
      }),
      TEST_ENV.GOOGLE_CLIENT_ID,
      now
    ),
    "ok@gmail.com"
  );
  assert.equal(
    extractEmailFromIdToken(
      makeFakeJwt({
        iss: "https://evil.example",
        aud: TEST_ENV.GOOGLE_CLIENT_ID,
        exp: Math.floor(now / 1000) + 300,
        email: "spoof@gmail.com",
      }),
      TEST_ENV.GOOGLE_CLIENT_ID,
      now
    ),
    ""
  );
  assert.equal(
    extractEmailFromIdToken(
      makeFakeJwt({
        iss: "https://accounts.google.com",
        aud: "wrong-client-id",
        exp: Math.floor(now / 1000) + 300,
        email: "spoof@gmail.com",
      }),
      TEST_ENV.GOOGLE_CLIENT_ID,
      now
    ),
    ""
  );
  assert.equal(
    extractEmailFromIdToken(
      makeFakeJwt({
        iss: "https://accounts.google.com",
        aud: TEST_ENV.GOOGLE_CLIENT_ID,
        exp: Math.floor(now / 1000) + 300,
        email_verified: false,
        email: "unverified@gmail.com",
      }),
      TEST_ENV.GOOGLE_CLIENT_ID,
      now
    ),
    ""
  );

  // Key rotation: ticket sealed with previous key still redeems with new primary key
  const oldKey = "OTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTBmZWRjYmE";
  const verifier = "verifier-rotation-012345678901234567890123456789012345";
  const challenge = await sha256Base64Url(verifier);
  const ticket = await sealJson(
    {
      jti: "rot-jti-1",
      access_token: "ya29.rot",
      refresh_token: "1//rot",
      expires_in: 3600,
      email: "rot@gmail.com",
      code_challenge: challenge,
      exp: now + 60_000,
    },
    oldKey
  );
  const rotatedEnv = {
    ...TEST_ENV,
    BROKER_SIGNING_KEYS_PREVIOUS: oldKey,
  };
  const handler = createBrokerHandler({
    nowFn: () => now,
    rateLimits: { "/v1/google/token": 2, "/v1/google/refresh": 2 },
  });
  const okRot = await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.7" },
      body: JSON.stringify({ ticket, code_verifier: verifier }),
    }),
    rotatedEnv
  );
  assert.equal(okRot.status, 200);
  assert.equal((await okRot.json()).email, "rot@gmail.com");

  // Rate limit triggers 429 on 3rd request from same IP
  await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.7" },
      body: JSON.stringify({ ticket: "bad", code_verifier: verifier }),
    }),
    rotatedEnv
  );
  const limited = await handler(
    new Request("https://auth.novium.test/v1/google/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.7" },
      body: JSON.stringify({ ticket: "bad", code_verifier: verifier }),
    }),
    rotatedEnv
  );
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, "rate_limited");
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
});
