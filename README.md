# Facebook Publisher (Express + HTML)

A small, independent Facebook Page text-publishing tester. It uses Express.js, one standalone HTML page, Meta Graph API, and Upstash Redis. It does **not** use Next.js or React and is not connected to CortexAI.

> **Testing status:** The source files and project wiring can be checked locally, but this package has not been tested against your Meta app or real Facebook credentials. A successful live test requires your Meta app configuration, granted permissions, an eligible Facebook account, and a Page on which that account can publish.

## Project structure

```text
facebook-publisher-express/
├── api/
│   ├── app.js             # Express app, OAuth, Redis session, Graph API routes
│   └── index.js           # Vercel serverless entry point
├── public/
│   └── index.html         # Single-page frontend (HTML/CSS/vanilla JS)
├── .env.example
├── .gitignore
├── package.json
├── server.js              # Local development server
├── vercel.json
└── README.md
```

## Requirements

- Node.js 20 or newer
- A Meta Developer app with Facebook Login / Facebook Login for Web enabled
- An Upstash Redis database with REST API access
- A Vercel account for deployment

## 1. Install dependencies

```bash
npm install
```

## 2. Configure environment variables

Copy `.env.example` to `.env` and fill in the values:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

### Where to obtain each value

| Variable | Where it comes from |
|---|---|
| `META_APP_ID` | Meta for Developers → My Apps → your app → App settings → Basic → App ID |
| `META_APP_SECRET` | Same page → App Secret. Reveal it only in the backend environment; never commit it. |
| `META_REDIRECT_URI` | The exact callback URL for this deployment: `https://YOUR-DOMAIN/api/auth/facebook/callback`. Add the identical URL to the Meta app's Valid OAuth Redirect URIs. |
| `META_GRAPH_API_VERSION` | A Graph API version supported by your Meta app. Check Meta's current Graph API version / changelog before setting it. Example in `.env.example`: `v24.0`. |
| `APP_ENCRYPTION_KEY` | Generate a random 32-byte key encoded as 64 hex characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `UPSTASH_REDIS_REST_URL` | Upstash Console → your Redis database → REST API → `UPSTASH_REDIS_REST_URL` |
| `UPSTASH_REDIS_REST_TOKEN` | Same REST API panel → `UPSTASH_REDIS_REST_TOKEN` |

Keep `.env` private. The `.gitignore` excludes it. Do not put secrets in `public/index.html`, browser JavaScript, GitHub, or client-side environment variables.

## 3. Configure the Meta Developer App

1. Open [Meta for Developers](https://developers.facebook.com/) and select or create your app.
2. Add and configure the Facebook Login product (the exact product label may vary in the Meta dashboard).
3. In Facebook Login settings, enable **Client OAuth Login** and **Web OAuth Login** if shown.
4. Add the exact callback URI to **Valid OAuth Redirect URIs**:
   - Local: `http://localhost:3000/api/auth/facebook/callback`
   - Vercel: `https://YOUR-PROJECT.vercel.app/api/auth/facebook/callback`
5. Add the required permissions to the app's use case / permissions configuration:
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_manage_posts`
6. Complete any required app settings, privacy policy, data deletion instructions, business verification, and App Review steps.
7. For real users outside app roles, the app generally needs the appropriate Live mode and Advanced Access / App Review approvals. Development mode is normally limited to app-role users.
8. The Facebook account used for testing must have a Page role/task that allows content creation.

Meta changes dashboard labels and review requirements over time. Follow the current Meta documentation and dashboard prompts.

## 4. Configure Upstash Redis

1. Sign in to [Upstash](https://console.upstash.com/).
2. Create a Redis database (choose a region suitable for your deployment).
3. Open the database's **REST API** section.
4. Copy the REST URL and REST token into `.env`.
5. Do not use a browser-exposed Redis token. These credentials are server-only.

The app stores OAuth state and encrypted connection/session data in Redis with expiration. It does not depend on local disk for production sessions or access tokens.

## 5. Run locally

Set `META_REDIRECT_URI` to the localhost callback in `.env`, then run:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Health check:

```text
http://localhost:3000/api/health
```

Expected response includes `{ "ok": true }`.

For local HTTP testing, the session cookie is HttpOnly and SameSite=Lax. In production it is also Secure.

## 6. Deploy to Vercel

1. Push this project to a **separate GitHub repository** (not your CortexAI repository).
2. In Vercel, choose **Add New → Project** and import that repository.
3. Keep the project root at the repository root. The included `vercel.json` routes `/api/*` to the Express serverless function and serves the static page from `public/`.
4. Deploy once to obtain the project domain.
5. In Vercel → Project → Settings → Environment Variables, add all seven variables from `.env.example`:
   - `META_APP_ID`
   - `META_APP_SECRET`
   - `META_REDIRECT_URI`
   - `META_GRAPH_API_VERSION`
   - `APP_ENCRYPTION_KEY`
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
6. Set `META_REDIRECT_URI` to `https://YOUR-PROJECT.vercel.app/api/auth/facebook/callback`.
7. Add that same exact URI to Meta's Valid OAuth Redirect URIs.
8. Apply variables to the environments you use (Production, Preview, Development). Redeploy after changing environment variables.

If using a custom domain, use its HTTPS callback URI in both Vercel and Meta.

## 7. Test Facebook login and publishing

1. Open the deployed site.
2. Click **Connect Facebook**.
3. Sign in and grant the requested permissions.
4. Meta redirects to `/api/auth/facebook/callback`; the backend validates OAuth state, exchanges the code, checks permissions, fetches Pages, encrypts tokens, and stores the session in Redis.
5. The page should show the connected account and Page dropdown.
6. Select a Page, enter text, and click **Publish post**.
7. A successful response shows the Page name and Meta post ID.
8. Use **Disconnect** to remove this app's Redis session and clear its cookie.

This is text-only Page feed publishing. It does not publish photos, videos, Reels, Stories, or personal-profile posts.

## API routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/auth/facebook/start` | Create one-time OAuth state and redirect to Meta |
| GET | `/api/auth/facebook/callback` | Validate state, exchange code, verify permissions, store connection |
| GET | `/api/connection` | Return safe account/Page metadata (never tokens) |
| POST | `/api/publish` | Verify selected Page belongs to session, then publish text |
| POST | `/api/disconnect` | Delete this app's Redis session and clear cookie |

## Security notes

- Meta App Secret and all access tokens remain on the server.
- OAuth state is random, one-time, stored in Redis, and expires after 10 minutes.
- Session IDs are random; cookies are HttpOnly, SameSite=Lax, and Secure in production. Cookie values are HMAC-signed.
- Redis session values have a seven-day TTL.
- User and Page access tokens are encrypted with AES-256-GCM before being stored in Redis.
- The frontend sends only a Page ID and post text. The backend checks that the Page ID is in the authenticated session and uses its server-stored encrypted Page token.
- Page access tokens are never returned by the API.
- Disconnect removes the local app session. It does not revoke the Meta grant at Facebook. To revoke app access entirely, remove the app from Facebook's Business Integrations / Apps settings.
- Use HTTPS in production and rotate secrets if they are exposed.
- For a higher-risk production deployment, add rate limiting, security headers (for example Helmet), audit logging, and a dedicated CSRF token in addition to SameSite cookie and origin checks.

## Troubleshooting

**Redirect URI mismatch**
- `META_REDIRECT_URI` must match the Meta dashboard entry exactly, including scheme, domain, path, and trailing slash behavior.
- Redeploy after updating Vercel variables.

**Invalid OAuth state**
- Start login again; OAuth state expires after 10 minutes and can only be used once.
- Confirm Upstash credentials are correct and that the browser accepts cookies.

**Missing permissions / permission error (#200 or #10)**
- Check that the three requested permissions are configured and granted.
- Confirm required Advanced Access / App Review and app mode for the Facebook account being tested.
- Ensure the user has the appropriate Page task/role.

**No Pages appear**
- Confirm the account manages at least one Facebook Page.
- Reconnect and grant `pages_show_list`.
- The current implementation reads up to 100 Pages from `/me/accounts`.

**Token expired / OAuthException code 190**
- Disconnect and reconnect. The UI reports that reconnection is required if the user token is no longer valid.
- Meta token lifetime and revocation behavior are controlled by Meta.

**Publishing fails**
- Verify the Page supports publishing and the account has content-creation permission.
- Check the Meta error returned in Vercel function logs.
- Confirm `pages_manage_posts` has been granted and approved for the app's mode.
- Ensure the Page ID selected in the browser belongs to the current Redis session.

**Upstash / Redis error**
- Confirm both REST URL and token are configured in the Vercel project and redeploy.
- Check the Upstash database is active and reachable.

**Encryption key error**
- `APP_ENCRYPTION_KEY` must be exactly 64 hex characters (32 bytes). Do not change it while encrypted sessions still exist; doing so makes those stored tokens unreadable. Disconnect/expire sessions or migrate data before rotating the key.

## Notes and known limitations

- This is an independent testing app. It has no shared credentials, routes, database, deployment, or configuration with CortexAI.
- The callback currently obtains and stores the Pages returned during OAuth. If Page permissions or Page access changes later, reconnect to refresh the Page list.
- Graph API versions and Meta permission requirements change. Review Meta's current documentation before production use.
- A Vercel deployment and syntax check do not prove a live Meta login or post succeeds. Complete an end-to-end test with your own app credentials and a test Page.
