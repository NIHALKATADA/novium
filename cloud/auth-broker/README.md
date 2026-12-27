# Novium Google Auth Broker (Cloudflare Worker)

Stateless OAuth 2.0 broker for Novium Desktop's 1-click Google Drive (`drive.appdata`) sign-in.
Keeps the shared Google Web OAuth `client_secret` strictly server-side so no secret is shipped in `novium.exe` or stored in GitHub. Zero user library or snapshot data ever passes through this Worker.

## Endpoints
- `GET /health` — health and secret configuration check
- `GET /v1/google/start` — validates `http://127.0.0.1:<port>/callback` + PKCE `S256`, seals state with AES-256-GCM, redirects to Google
- `GET /v1/google/callback` — exchanges Google code using server-side secret, seals short-lived (60s) one-time `ticket`, redirects back to loopback
- `POST /v1/google/token` — verifies PKCE `code_verifier` and single-use ticket, returns `{ access_token, refresh_token, expires_in, email }` once
- `POST /v1/google/refresh` — refreshes expired access tokens using server-side secret

## Local Tests
```powershell
cd cloud\auth-broker
npm test
```

## Deploy to Cloudflare Workers
1. In your shared GCP project (`artful-willow-516301-r6`), create a **Web application** OAuth client with authorized redirect URI:
   `https://<your-worker-subdomain>.workers.dev/v1/google/callback`
2. Authenticate and set the 3 secrets:
   ```powershell
   npx wrangler login
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   # Generate a 32-byte base64url key (e.g. node -e "console.log(crypto.randomBytes(32).toString('base64url'))")
   npx wrangler secret put BROKER_SIGNING_KEY
   npx wrangler deploy
   ```
3. Build desktop Novium with `NOVIUM_AUTH_BROKER_URL=https://<your-worker-subdomain>.workers.dev` and mobile Novium with `--dart-define=GOOGLE_SERVER_CLIENT_ID=<your-web-client-id>`.
