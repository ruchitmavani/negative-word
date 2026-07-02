import { PlaywrightBrowser } from "bedrock-agentcore/browser/playwright";
import { Browser } from "bedrock-agentcore/browser";

// ---------------------------------------------------------------------------
// Server-side registry of live AgentCore browser sessions.
//
// A session holds ONE PlaywrightBrowser instance, which is both:
//   - the AI "agent" driving the browser over the automation stream, and
//   - the handle we use to mint the human's live-view URL and to enable/disable
//     the automation stream for takeover.
//
// Next.js route handlers are stateless per request, so we keep this in a
// module-level map pinned to globalThis (survives dev HMR). This works because
// `next dev` / `next start` is a single Node process — it is NOT suitable for a
// multi-instance/serverless deployment, where you'd move this state to Redis or
// similar. Fine for a demo.
// ---------------------------------------------------------------------------

const REGION = process.env.AWS_REGION ?? "us-west-2";
const VIEWPORT = { width: 1280, height: 720 };
const URL_TTL_SECONDS = 300;

// The agent checks the pause flag between every character, so a takeover halts
// it within a single step — you can watch it stop mid-word.
const TYPE_INTERVAL_MS = 120;
const PAUSE_POLL_MS = 300;

// A long paragraph the agent types out slowly (~40s of continuous, visible
// activity), giving you plenty of time to interrupt it mid-task.
const MESSAGE =
  "Hello! I am an AI agent typing inside a cloud browser that is streamed to " +
  "you over AWS DCV. I am entering this text one character at a time so you " +
  'can watch me work in real time. Click "Take control" at any moment and my ' +
  "typing stops instantly — then you can click into this box and type anything " +
  "yourself. When you release control, I pick the task back up from the start. " +
  "That is the whole point of the human-in-the-loop takeover demo. ";

// A self-contained editor page (a data: URL, so there is no network dependency
// to flake) with a big textarea for the agent — and you — to type into.
const EDITOR_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Agent typing demo</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;background:#0b1020;color:#e6e9f5">
<div style="padding:28px">
<h1 style="font-size:24px;margin:0 0 8px">🤖 Agent live-typing demo</h1>
<p style="opacity:.7;margin:0 0 16px">The agent types below continuously. Take control, click into the box, and type yourself — the agent halts. Release to let it resume.</p>
<textarea id="t" style="width:100%;height:62vh;font-size:20px;line-height:1.5;padding:18px;box-sizing:border-box;border-radius:12px;border:1px solid #33406a;background:#111830;color:#e6e9f5;outline:none"></textarea>
</div></body></html>`;
const EDITOR_URL = "data:text/html;charset=utf-8," + encodeURIComponent(EDITOR_HTML);

type Entry = {
  browser: PlaywrightBrowser;
  sessionId: string;
  signedUrl: string;
  width: number;
  height: number;
  humanControl: boolean;
  agentActive: boolean;
  lastAction: string;
  lastActionAt: number;
  charIndex: number;
  stopped: boolean;
};

type Registry = Map<string, Entry>;

const g = globalThis as unknown as { __agentSessions?: Registry };
const sessions: Registry = (g.__agentSessions ??= new Map());

// The SDK's _ensureConnected() only re-dials Playwright when its internal refs
// are null — it will NOT heal a connection that was cut by disabling the
// automation stream. Null the refs so the next automation call reconnects
// cleanly against the (re-enabled) stream.
function forceReconnect(browser: PlaywrightBrowser) {
  const anyB = browser as unknown as {
    _playwrightBrowser: unknown;
    _playwrightPage: unknown;
  };
  anyB._playwrightBrowser = null;
  anyB._playwrightPage = null;
}

// Fully detaches the automation (CDP) client from the browser — not just
// disabling the stream. While a CDP client is attached, the DCV live-view
// stream does not receive input control, so a human cannot click/type. Closing
// it (disconnect only — the remote AWS browser session keeps running) hands
// input to the live view. The next automation call reconnects via
// _ensureConnected() because the refs are nulled.
async function detachAutomation(browser: PlaywrightBrowser) {
  const anyB = browser as unknown as {
    _playwrightBrowser: { close: () => Promise<void> } | null;
    _playwrightPage: unknown;
  };
  try {
    await anyB._playwrightBrowser?.close();
  } catch {
    /* best effort — connection may already be gone */
  }
  anyB._playwrightBrowser = null;
  anyB._playwrightPage = null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Blocks while the human holds control. Checked between every character so a
// takeover stops the agent almost immediately.
async function waitWhilePaused(entry: Entry) {
  while (!entry.stopped && (entry.humanControl || !entry.agentActive)) {
    await sleep(PAUSE_POLL_MS);
  }
}

// The agent's long-running task: repeatedly type MESSAGE into the editor page,
// one character at a time. It bails out of the current pass the instant a
// takeover flips the flags, waits for release, then starts the task over.
// Swap this loop for a real Bedrock Converse tool-use loop to make it a true AI
// agent — the takeover mechanics are unchanged.
async function runAgent(entry: Entry) {
  while (!entry.stopped) {
    await waitWhilePaused(entry);
    if (entry.stopped) break;
    try {
      entry.charIndex = 0;
      entry.lastAction = "agent: opening editor";
      entry.lastActionAt = Date.now();
      await entry.browser.navigate({ url: EDITOR_URL });
      await entry.browser.click({ selector: "#t" });

      for (let i = 0; i < MESSAGE.length; i++) {
        if (entry.stopped || entry.humanControl || !entry.agentActive) break;
        await entry.browser.type({ selector: "#t", text: MESSAGE[i] });
        entry.charIndex = i + 1;
        entry.lastAction = `agent: typing ${entry.charIndex}/${MESSAGE.length}`;
        entry.lastActionAt = Date.now();
        await sleep(TYPE_INTERVAL_MS);
      }

      if (entry.charIndex >= MESSAGE.length) {
        entry.lastAction = "agent: finished the paragraph — restarting shortly";
        entry.lastActionAt = Date.now();
        await sleep(2500);
      }
    } catch (err) {
      // Connection likely dropped (e.g. right after a takeover detaches CDP);
      // reset and let the next pass reconnect via _ensureConnected().
      forceReconnect(entry.browser);
      // If the human is in control, the disconnect was expected — keep the
      // "human in control" status rather than surfacing a scary reconnect error.
      if (!entry.humanControl && entry.agentActive) {
        entry.lastAction = `agent: reconnecting (${err instanceof Error ? err.message.split("\n")[0] : "error"})`;
        entry.lastActionAt = Date.now();
      }
      await sleep(600);
    }
  }
}

export async function startAgentSession() {
  const browser = new PlaywrightBrowser({ region: REGION });
  await browser.startSession({ sessionName: "takeover-demo", viewport: VIEWPORT });
  const signedUrl = await browser.generateLiveViewUrl(URL_TTL_SECONDS);
  const sessionId = (browser as unknown as { _session: { sessionId: string } })._session.sessionId;

  const entry: Entry = {
    browser,
    sessionId,
    signedUrl,
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    humanControl: false,
    agentActive: true,
    lastAction: "agent: starting",
    lastActionAt: Date.now(),
    charIndex: 0,
    stopped: false,
  };
  sessions.set(sessionId, entry);
  void runAgent(entry);

  return { sessionId, signedUrl, width: entry.width, height: entry.height };
}

export function getStatus(sessionId: string) {
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  return {
    sessionId,
    controller: entry.humanControl ? "human" : "agent",
    agentActive: entry.agentActive,
    lastAction: entry.lastAction,
    lastActionAt: entry.lastActionAt,
  };
}

// Human takes over: freeze the agent loop, then disable the automation stream
// so AgentCore stops accepting agent input. The human now drives via the DCV
// live view. This is the AWS-recommended pattern for e.g. entering credentials
// the agent should not see.
export async function takeControl(sessionId: string) {
  const entry = sessions.get(sessionId);
  if (!entry) throw new Error("Unknown session");
  entry.humanControl = true;
  entry.agentActive = false;
  entry.lastAction = "human: taking control (automation detached)";
  entry.lastActionAt = Date.now();
  await entry.browser.updateBrowserStream({ streamStatus: "DISABLED" });
  // Detach the CDP client so the DCV live view receives input control.
  await detachAutomation(entry.browser);
  return getStatus(sessionId);
}

// Human releases: re-enable the automation stream, force a clean Playwright
// reconnect, then resume the agent loop.
export async function releaseControl(sessionId: string) {
  const entry = sessions.get(sessionId);
  if (!entry) throw new Error("Unknown session");
  await entry.browser.updateBrowserStream({ streamStatus: "ENABLED" });
  forceReconnect(entry.browser);
  entry.humanControl = false;
  entry.agentActive = true;
  entry.lastAction = "agent: resuming";
  entry.lastActionAt = Date.now();
  return getStatus(sessionId);
}

// Lists ALL browser sessions in the account/region (not just ones this app
// started), paging through results. `tracked` flags sessions this process is
// driving — anything READY but untracked is an orphan you may want to stop.
export async function listAllSessions(status?: string) {
  const browser = new Browser({ region: REGION });
  const items: Array<{
    sessionId: string;
    name: string;
    status: string;
    createdAt: Date;
    lastUpdatedAt: Date;
  }> = [];
  let nextToken: string | undefined;
  do {
    const res = await browser.listSessions({ status, maxResults: 100, nextToken });
    items.push(...res.items);
    nextToken = res.nextToken;
  } while (nextToken);
  return items.map((s) => ({ ...s, tracked: sessions.has(s.sessionId) }));
}

export async function stopAgentSession(sessionId: string) {
  const entry = sessions.get(sessionId);
  if (!entry) return;
  entry.stopped = true;
  sessions.delete(sessionId);
  await entry.browser.stopSession().catch(() => {});
}
