#!/usr/bin/env node
// Playlog agent: polls Steam and posts the running game's lifetime playtime.
// Windowless by design; everything it reports goes to agent.log.

const fs = require("node:fs");
const path = require("node:path");

// Packaged as an .exe, __dirname is a read-only snapshot inside the binary;
// logs belong next to the executable.
const APP_DIR = process.pkg ? path.dirname(process.execPath) : __dirname;
const LOG = path.join(APP_DIR, "agent.log");

function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.join(" ")}`;
  try {
    fs.appendFileSync(LOG, line + "\n");
  } catch {}
  if (process.env.PLAYLOG_VERBOSE) console.log(line);
}

// A packaged exe does not inherit the shell's environment, so read .env first.
if (!process.pkg || !process.env.STEAM_KEY) {
  try {
    require("dotenv").config({ path: path.join(APP_DIR, ".env") });
  } catch {}
}

function env(name, fallback) {
  const v = process.env[name] ?? fallback;
  if (!v) {
    log("fatal: missing env", name);
    process.exit(1);
  }
  return v;
}

const STEAM_KEY = env("STEAM_KEY");
const STEAM_ID = env("STEAM_ID");
const PLAYLOG_URL = env("PLAYLOG_URL").replace(/\/$/, "");
const AGENT_TOKEN = env("AGENT_TOKEN");
// Overridable so the self-check can point at a mock.
const STEAM = process.env.STEAM_API_BASE ?? "https://api.steampowered.com";
const BUSY_MS = Number(process.env.POLL_BUSY_MS ?? 5 * 60_000);
const IDLE_MS = Number(process.env.POLL_IDLE_MS ?? 30 * 60_000);

const COVER = (appid) => `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/header.jpg`;

async function steamJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`steam ${res.status} ${url.split("?")[0]}`);
  return res.json();
}

/** Every owned game with playtime, in the shape /api/import expects. */
async function ownedGames() {
  const url = `${STEAM}/IPlayerService/GetOwnedGames/v1/?key=${STEAM_KEY}&steamid=${STEAM_ID}&include_appinfo=1&include_played_free_games=1&format=json`;
  const data = await steamJson(url);
  const games = data?.response?.games ?? [];
  return games.map((g) => ({
    appId: g.appid,
    name: g.name,
    // playtime_forever is minutes.
    playtimeMinutes: g.playtime_forever ?? 0,
    headerImageUrl: COVER(g.appid),
  }));
}

/** The appid currently being played, or null. */
async function nowPlayingAppId() {
  const url = `${STEAM}/ISteamUser/GetPlayerSummaries/v2/?key=${STEAM_KEY}&steamids=${STEAM_ID}&format=json`;
  const data = await steamJson(url);
  const gameid = data?.players?.[0]?.gameid;
  return gameid ? Number(gameid) : null;
}

async function post(pathname, body) {
  const res = await fetch(`${PLAYLOG_URL}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${AGENT_TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${pathname} -> ${res.status}`);
  return res.json();
}

let lastSeenAppId = null;

async function pollOnce() {
  const all = await ownedGames();
  const appId = await nowPlayingAppId();

  // A game bought while the agent runs is not in the server yet; sync would 404.
  if (appId && !all.some((g) => g.appId === appId)) {
    log("warn: unknown game", appId, "- re-importing");
    await importLibrary(all);
  }

  // Steam lumps playtime in on exit, so the last total must be reported even
  // though the game is no longer running.
  const exiting = !appId && lastSeenAppId ? lastSeenAppId : null;
  const nowPlaying = appId
    ? { appId, totalMinutes: all.find((g) => g.appId === appId)?.playtimeMinutes ?? null }
    : null;
  if (nowPlaying && nowPlaying.totalMinutes === null) {
    log("warn: no playtime for", appId, "- skipping this poll");
    return { appId, busy: true };
  }
  const lastTotals = exiting
    ? [{ appId: exiting, totalMinutes: all.find((g) => g.appId === exiting)?.playtimeMinutes ?? 0 }]
    : undefined;

  lastSeenAppId = appId;
  const body = { capturedAt: new Date().toISOString(), nowPlaying, lastTotals };

  let status = "ok";
  try {
    await post("/api/sync", body);
  } catch (e) {
    status = String(e.message ?? e);
    throw e;
  } finally {
    log(
      status === "ok" ? "sync" : "sync-failed",
      appId ?? "idle",
      nowPlaying ? `${nowPlaying.totalMinutes}min` : "-",
      status
    );
  }
  return { appId, busy: Boolean(appId) };
}

async function importLibrary(owned) {
  const all = owned ?? (await ownedGames());
  const playable = all.filter((g) => g.playtimeMinutes > 0);
  const out = await post("/api/import", { games: playable });
  log("import", `imported=${out.imported}`, `skipped=${out.skipped}`);
  return all;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log("start", `player=${STEAM_ID}`);

  // Import is retried separately: a cold Render instance can take a minute.
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await importLibrary();
      break;
    } catch (e) {
      log("import-failed", String(e.message ?? e), `attempt=${attempt}`);
      if (attempt === 5) log("warn: continuing without import; sync will 404 for unknown games");
      await sleep(60_000);
    }
  }

  if (process.env.POLL_ONCE) return;

  for (;;) {
    let busy = false;
    try {
      const r = await pollOnce();
      busy = r.busy;
    } catch {
      // Idempotent sync makes retrying free; a few quick retries cover a cold start.
      let recovered = false;
      for (let i = 0; i < 3 && !recovered; i++) {
        await sleep(60_000);
        try {
          const r = await pollOnce();
          busy = r.busy;
          recovered = true;
        } catch {}
      }
    }
    await sleep(busy ? BUSY_MS : IDLE_MS);
  }
}

main().catch((e) => {
  log("fatal", String(e?.stack ?? e));
  process.exit(1);
});
