"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

// BrowserLiveView uses WebSocket + web workers and cannot be server-rendered,
// so load it client-side only.
const BrowserLiveView = dynamic(
  () => import("bedrock-agentcore/browser/live-view").then((m) => m.BrowserLiveView),
  { ssr: false },
);

type Session = { sessionId: string; signedUrl: string; width: number; height: number };
type Status = { controller: "human" | "agent"; agentActive: boolean; lastAction: string };

export default function LiveView() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [phase, setPhase] = useState<"idle" | "starting" | "live" | "error">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const start = useCallback(async () => {
    setPhase("starting");
    setError(null);
    try {
      const res = await fetch("/api/live-view", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to start session");
      setSession(data as Session);
      setPhase("live");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start session");
      setPhase("error");
    }
  }, []);

  const stop = useCallback(async () => {
    const s = sessionRef.current;
    setSession(null);
    setStatus(null);
    setPhase("idle");
    if (s) {
      await fetch(`/api/live-view?sessionId=${encodeURIComponent(s.sessionId)}`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => {});
    }
  }, []);

  const control = useCallback(async (action: "take" | "release") => {
    const s = sessionRef.current;
    if (!s) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/live-view/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: s.sessionId, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Failed to ${action} control`);
      setStatus(data as Status);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} control`);
    } finally {
      setBusy(false);
    }
  }, []);

  // Poll agent status while live so the UI reflects what the agent is doing.
  useEffect(() => {
    if (!session) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(
          `/api/live-view/control?sessionId=${encodeURIComponent(session.sessionId)}`,
        );
        if (res.ok && active) setStatus((await res.json()) as Status);
      } catch {
        /* transient — ignore */
      }
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [session]);

  // Best-effort cleanup so we don't leak (billable) sessions on unload.
  useEffect(() => {
    const handler = () => {
      const s = sessionRef.current;
      if (s) navigator.sendBeacon?.(`/api/live-view?sessionId=${encodeURIComponent(s.sessionId)}`);
    };
    window.addEventListener("pagehide", handler);
    return () => window.removeEventListener("pagehide", handler);
  }, []);

  const human = status?.controller === "human";

  return (
    <div className="flex flex-col gap-6 w-full flex-1">
      {/* Top dashboard summary and toolbar */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {/* Status Icon Indicator */}
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
            phase === "live"
              ? human
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
              : phase === "starting"
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
              : phase === "error"
              ? "bg-red-500/10 text-red-600 dark:text-red-400"
              : "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400"
          }`}>
            {phase === "live" ? (
              human ? (
                // Human hand icon
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122" />
                </svg>
              ) : (
                // Robot icon
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" />
                </svg>
              )
            ) : phase === "starting" ? (
              // Loading/pulsing spinner
              <svg className="w-6 h-6 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 1121.21 7.89M9 11l3 3L22 4" />
              </svg>
            ) : (
              // Monitor/Offline icon
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 9.75l4.5 4.5m0-4.5l-4.5 4.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-zinc-950 dark:text-zinc-50 text-sm">Session Control</span>
              {/* Badge */}
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold select-none ${
                phase === "live"
                  ? human
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                  : phase === "starting"
                  ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : phase === "error"
                  ? "bg-red-500/10 text-red-700 dark:text-red-300"
                  : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${
                  phase === "live"
                    ? human
                      ? "bg-emerald-500 animate-pulse"
                      : "bg-indigo-500 animate-pulse"
                    : phase === "starting"
                    ? "bg-amber-500 animate-pulse"
                    : phase === "error"
                    ? "bg-red-500"
                    : "bg-zinc-400"
                }`}></span>
                {phase === "live"
                  ? human
                    ? "Interactive Manual Control"
                    : "Autonomous Agent Running"
                  : phase === "starting"
                  ? "Initializing Session..."
                  : phase === "error"
                  ? "Connection Error"
                  : "Offline"}
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {phase === "live"
                ? `Active Session ID: ${session?.sessionId.slice(0, 8)}...`
                : "Launch a remote virtual browser instance to monitor and control agent runs."}
            </p>
          </div>
        </div>

        {/* Control Action Buttons */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {phase !== "live" ? (
            <button
              onClick={start}
              disabled={phase === "starting"}
              className="w-full md:w-auto bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-4.5 py-2.5 rounded-xl shadow-lg shadow-indigo-500/15 active:scale-[0.98] transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2 text-sm cursor-pointer"
            >
              {phase === "starting" ? (
                <>
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  Starting Session…
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
                  </svg>
                  Start Session
                </>
              )}
            </button>
          ) : (
            <>
              {session && (
                <>
                  <button
                    onClick={() => control("take")}
                    disabled={busy || human}
                    className="flex-1 md:flex-initial bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-4.5 py-2.5 rounded-xl shadow-lg shadow-emerald-500/15 active:scale-[0.98] transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2 text-sm cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.002 8.25L18 11.25M18 11.25L15.002 14.25M18 11.25H9.75M9.75 11.25H8.25a3 3 0 100 6h4.5M9.75 11.25v6" />
                    </svg>
                    Take Control
                  </button>

                  <button
                    onClick={() => control("release")}
                    disabled={busy || !human}
                    className="flex-1 md:flex-initial bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 font-semibold px-4.5 py-2.5 rounded-xl shadow-lg active:scale-[0.98] transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2 text-sm cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 12c0-1.232-.046-2.453-.138-3.662a4.006 4.006 0 00-3.7-3.7 48.678 48.678 0 00-7.324 0 4.006 4.006 0 00-3.7 3.7c-.017.22-.032.441-.046.662M19.5 12l3-3m-3 3l-3-3m-12 3c0 1.232.046 2.453.138 3.662a4.006 4.006 0 003.7 3.7 48.656 48.656 0 007.324 0 4.006 4.006 0 003.7-3.7c.017-.22.032-.441.046-.662M4.5 12l-3 3m3-3l3 3" />
                    </svg>
                    Release to Agent
                  </button>

                  <button
                    onClick={stop}
                    disabled={busy}
                    className="w-full md:w-auto bg-red-50 hover:bg-red-100 text-red-600 dark:bg-red-950/20 dark:hover:bg-red-950/30 dark:text-red-400 font-semibold px-4.5 py-2.5 rounded-xl border border-red-200/60 dark:border-red-900/50 active:scale-[0.98] transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2 text-sm cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 7.5A2.25 2.25 0 017.5 5.25h9a2.25 2.25 0 012.25 2.25v9a2.25 2.25 0 01-2.25 2.25h-9a2.25 2.25 0 01-2.25-2.25v-9z" />
                    </svg>
                    Stop Session
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Error alert banner */}
      {error && (
        <div className="bg-red-50 border-l-4 border-red-500 p-4 rounded-r-xl dark:bg-red-950/20 dark:border-red-800 flex gap-3 items-start animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="text-red-500 dark:text-red-400 mt-0.5">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <div className="flex-1">
            <h3 className="text-sm font-bold text-red-800 dark:text-red-200">Session Error</h3>
            <p className="text-xs text-red-700 dark:text-red-300 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Control Details Console and Instructions */}
      {session && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
          <div className="lg:col-span-1 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4.5 flex flex-col justify-between gap-3">
            <div>
              <span className="text-[10px] font-bold tracking-wider uppercase text-zinc-400 dark:text-zinc-500">Current Mode</span>
              <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-50 mt-1 flex items-center gap-2">
                {human ? (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    🙋 Human Control
                  </>
                ) : (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-pulse"></span>
                    🤖 Agent Automation
                  </>
                )}
              </h3>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {human 
                ? "Automation is temporarily paused. You can click directly inside the live viewport below to navigate, type, and control the browser manually." 
                : "The autonomous agent has complete control over this browser stream. It will execute steps to fulfill the user's task."}
            </p>
          </div>

          <div className="lg:col-span-2 bg-zinc-950 border border-zinc-800 rounded-2xl p-4.5 flex flex-col justify-between gap-3 shadow-inner">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold tracking-wider uppercase text-zinc-500 font-mono">Agent Action Log</span>
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
              </span>
            </div>
            
            <div className="flex-1 min-h-[56px] flex items-center bg-zinc-900/60 rounded-xl px-4 py-3 border border-zinc-800/40">
              <code className="text-xs text-zinc-200 font-mono break-all line-clamp-2">
                {status?.lastAction ? (
                  <>
                    <span className="text-indigo-400 mr-2 font-bold select-none">&gt;</span>
                    {status.lastAction}
                  </>
                ) : (
                  <span className="text-zinc-500 italic">Waiting for agent to initiate actions...</span>
                )}
              </code>
            </div>

            <p className="text-[10px] text-zinc-600 font-mono">
              Stream format: dcvesm // Status polling active
            </p>
          </div>
        </div>
      )}

      {/* Viewport or Offline Placeholder Card */}
      {session ? (
        <div className={`flex-1 min-h-[520px] rounded-2xl overflow-hidden bg-zinc-950 shadow-2xl relative border-2 flex flex-col transition-all duration-300 ${
          human ? "border-emerald-500/80 shadow-emerald-500/5" : "border-indigo-600/30 dark:border-indigo-500/20"
        }`}>
          {/* Mock Browser Header */}
          <div className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-4 py-2.5 flex items-center justify-between text-xs select-none">
            {/* macOS dots */}
            <div className="flex items-center gap-1.5 w-16">
              <span className="w-3 h-3 rounded-full bg-red-400 dark:bg-red-500/70"></span>
              <span className="w-3 h-3 rounded-full bg-yellow-400 dark:bg-yellow-500/70"></span>
              <span className="w-3 h-3 rounded-full bg-green-400 dark:bg-green-500/70"></span>
            </div>
            {/* Address bar */}
            <div className="flex-1 max-w-md mx-4 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg py-1 px-3 flex items-center justify-center gap-1.5 text-zinc-500 dark:text-zinc-400 font-mono text-[11px] shadow-sm">
              <svg className="w-3.5 h-3.5 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
              </svg>
              <span className="truncate">secure-stream://{session.sessionId.slice(0, 12)}...</span>
            </div>
            {/* Resolution/Details */}
            <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500 dark:text-zinc-400 bg-white dark:bg-zinc-950 px-2.5 py-1 rounded border border-zinc-200/60 dark:border-zinc-800">
              <span>{session.width} × {session.height}</span>
            </div>
          </div>

          {/* Browser Live View Stream Component */}
          <div className="flex-1 bg-zinc-950 relative overflow-hidden flex flex-col justify-stretch">
            <BrowserLiveView
              signedUrl={session.signedUrl}
              remoteWidth={session.width}
              remoteHeight={session.height}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-[460px] bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-sm flex flex-col items-center justify-center p-8 text-center">
          <div className="w-16 h-16 rounded-2xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-100 dark:border-zinc-800/80 flex items-center justify-center mb-5 text-zinc-400 dark:text-zinc-500">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" />
            </svg>
          </div>
          <h3 className="text-base font-bold text-zinc-950 dark:text-zinc-50">Browser Stream Offline</h3>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-sm mt-2 mb-6 leading-relaxed">
            Launch a virtual web session to monitor live automation runs, take interactive control, and inspect browser state.
          </p>
          <button
            onClick={start}
            disabled={phase === "starting"}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-6 py-3 rounded-xl shadow-lg shadow-indigo-500/15 active:scale-[0.98] transition-all duration-200 flex items-center gap-2.5 text-sm cursor-pointer"
          >
            <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
            </svg>
            Launch Live Session
          </button>
        </div>
      )}
    </div>
  );
}

