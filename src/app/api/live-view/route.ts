import { NextResponse } from "next/server";
import { startAgentSession, stopAgentSession } from "@/lib/agent-sessions";

// Runs only on the server, where AWS credentials live. The DCV video stream
// flows directly from AgentCore to the user's browser and does NOT pass through
// this server — we only start the session and mint a short-lived presigned URL.
export const runtime = "nodejs";

// POST /api/live-view — start a browser session, launch the agent, return the
// presigned live-view URL + viewport (so the client's remoteWidth/remoteHeight
// match the session and avoid cropping/black bars).
export async function POST() {
  try {
    const session = await startAgentSession();
    return NextResponse.json(session);
  } catch (err) {
    console.error("Failed to start live-view session:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to start session" },
      { status: 500 },
    );
  }
}

// DELETE /api/live-view?sessionId=... — stop the session (releases resources;
// sessions bill while active).
export async function DELETE(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  if (!sessionId) {
    return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
  }
  try {
    await stopAgentSession(sessionId);
    return NextResponse.json({ stopped: sessionId });
  } catch (err) {
    console.error("Failed to stop live-view session:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to stop session" },
      { status: 500 },
    );
  }
}
