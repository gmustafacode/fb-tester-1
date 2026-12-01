import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
app.use(express.static(publicDir));

const OAUTH_TTL_MS = 10 * 60 * 1000;
const REQUIRED_PERMISSIONS = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];

const oauthStates = new Map();
function storeOauthState(state) {
  oauthStates.set(state, Date.now() + OAUTH_TTL_MS);
  for (const [k, v] of oauthStates) if (v <= Date.now()) oauthStates.delete(k);
}
function consumeOauthState(state) {
  const expiry = oauthStates.get(state);
  oauthStates.delete(state);
  return expiry !== undefined && expiry > Date.now();
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function graphVersion() {
  return (process.env.META_GRAPH_API_VERSION || "v24.0").replace(/^\/+|\/+$/g, "");
}
function newId() { return crypto.randomBytes(32).toString("base64url"); }

function publicError(error) {
  const message = error?.message || "Unexpected server error";
  if (/invalid oauth access token|access token has expired|session has expired/i.test(message)) return "Facebook access has expired. Connect Facebook again.";
  if (/permission|(#200)|(#10)/i.test(message)) return "Facebook denied this action. Check that the app has the required Page permissions and that the selected user has Page access.";
  return message;
}

async function graph(path, params = {}) {
  const url = new URL(`https://graph.facebook.com/${graphVersion()}/${path.replace(/^\/+/, "")}`);
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) {
    const err = new Error(body.error?.message || `Meta Graph API returned HTTP ${response.status}`);
    err.status = response.status;
    err.meta = body.error;
    throw err;
  }
  return body;
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "facebook-publisher", timestamp: new Date().toISOString() }));

app.get("/api/auth/facebook/start", (_req, res, next) => {
  try {
    const state = newId();
    storeOauthState(state);
    const url = new URL(`https://www.facebook.com/${graphVersion()}/dialog/oauth`);
    url.search = new URLSearchParams({
      client_id: requiredEnv("META_APP_ID"),
      redirect_uri: requiredEnv("META_REDIRECT_URI"),
      state,
      response_type: "code",
      scope: REQUIRED_PERMISSIONS.join(",")
    }).toString();
    res.redirect(url.toString());
  } catch (error) { next(error); }
});

app.get("/api/auth/facebook/callback", async (req, res, next) => {
  try {
    const { code, state, error, error_description: description } = req.query;
    if (error) return res.redirect(`/?oauth_error=${encodeURIComponent(description || error)}`);
    if (typeof code !== "string" || typeof state !== "string") return res.status(400).send("Missing OAuth code or state.");
    if (!consumeOauthState(state)) return res.status(400).send("OAuth state is invalid or expired. Start the connection again.");

    const tokenUrl = new URL(`https://graph.facebook.com/${graphVersion()}/oauth/access_token`);
    tokenUrl.search = new URLSearchParams({
      client_id: requiredEnv("META_APP_ID"),
      client_secret: requiredEnv("META_APP_SECRET"),
      redirect_uri: requiredEnv("META_REDIRECT_URI"),
      code
    }).toString();
    const tokenResponse = await fetch(tokenUrl, { signal: AbortSignal.timeout(20000) });
    const tokenBody = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || tokenBody.error || !tokenBody.access_token) throw new Error(tokenBody.error?.message || "Could not exchange Facebook authorization code.");

    const userToken = tokenBody.access_token;
    const user = await graph("me", { fields: "id,name", access_token: userToken });
    const permissions = await graph("me/permissions", { access_token: userToken });
    const granted = new Set((permissions.data || []).filter(p => p.status === "granted").map(p => p.permission));
    const missing = REQUIRED_PERMISSIONS.filter(p => !granted.has(p));
    if (missing.length) throw new Error(`Missing required Facebook permissions: ${missing.join(", ")}. Reconnect and grant them.`);

    const pagesResponse = await graph("me/accounts", { fields: "id,name,access_token,tasks", limit: 100, access_token: userToken });
    const sessionData = {
      userId: user.id,
      userName: user.name,
      userToken,
      pages: (pagesResponse.data || []).map(page => ({
        id: page.id,
        name: page.name,
        tasks: page.tasks || [],
        token: page.access_token
      })),
      connectedAt: new Date().toISOString()
    };
    // Store the session in the browser's localStorage, then redirect home.
    res.set("Content-Type", "text/html");
    res.send(
      `<!doctype html><html><head><meta charset="utf-8"><title>Connecting…</title>` +
      `<meta http-equiv="refresh" content="0;url=/"></head>` +
      `<body style="font-family:system-ui;padding:40px;color:#444">Connecting…</body>` +
      `<script>localStorage.setItem("fbp_session", ${JSON.stringify(JSON.stringify(sessionData))});</script>` +
      `</html>`
    );
  } catch (error) { next(error); }
});

// Verify a user token is still valid. The frontend calls this on load with the
// token it pulled from localStorage.
app.post("/api/connection", async (req, res, next) => {
  try {
    const userToken = typeof req.body?.userToken === "string" ? req.body.userToken : "";
    const storedPages = Array.isArray(req.body?.pages) ? req.body.pages : [];
    if (!userToken) return res.json({ connected: false, pages: [] });
    try {
      const me = await graph("me", { fields: "id,name", access_token: userToken });
      return res.json({ connected: true, account: { id: me.id, name: me.name }, pages: storedPages, connectedAt: req.body?.connectedAt });
    } catch (error) {
      if (error.meta?.code === 190) return res.json({ connected: false, expired: true, pages: [], message: "Facebook token expired. Connect Facebook again." });
      throw error;
    }
  } catch (error) { next(error); }
});

app.post("/api/publish", async (req, res, next) => {
  try {
    const pageId = typeof req.body?.pageId === "string" ? req.body.pageId.trim() : "";
    const pageToken = typeof req.body?.pageToken === "string" ? req.body.pageToken : "";
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!pageId || !pageToken) return res.status(400).json({ error: "Select a Facebook Page and connect first." });
    if (!message) return res.status(400).json({ error: "Post text cannot be empty." });
    if (message.length > 63206) return res.status(400).json({ error: "Post text is too long." });
    const verifiedPage = await graph(pageId, { fields: "id,name", access_token: pageToken });
    const result = await graph(`${pageId}/feed`, { message, access_token: pageToken });
    res.json({ success: true, postId: result.id, page: verifiedPage.name, message: "Post published successfully." });
  } catch (error) { next(error); }
});

app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found." }));
app.use((error, _req, res, _next) => {
  console.error("[facebook-publisher]", error?.meta || error);
  if (res.headersSent) return;
  const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
  res.status(status).json({ error: publicError(error) });
});

export default app;
