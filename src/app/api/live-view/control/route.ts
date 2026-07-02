import { NextResponse } from "next/server";
import { getStatus, takeControl, releaseControl } from "@/lib/agent-sessions";

export const runtime = "nodejs";

// GET /api/live-view/control?sessionId=... — poll current controller + last action.
export async function GET(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  if (!sessionId) {
    return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
  }
  const status = getStatus(sessionId);
  if (!status) return NextResponse.json({ error: "Unknown session" }, { status: 404 });
  return NextResponse.json(status);
}

// POST /api/live-view/control  { sessionId, action: 'take' | 'release' }
// Toggles the automation stream to hand control between the agent and the human.
export async function POST(request: Request) {
  let body: { sessionId?: string; action?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { sessionId, action } = body;
  if (!sessionId || (action !== "take" && action !== "release")) {
    return NextResponse.json(
      { error: "sessionId and action ('take' | 'release') are required" },
      { status: 400 },
    );
  }
  try {
    const status =
      action === "take" ? await takeControl(sessionId) : await releaseControl(sessionId);
    return NextResponse.json(status);
  } catch (err) {
    console.error(`Failed to ${action} control:`, err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : `Failed to ${action} control` },
      { status: 500 },
    );
  }
}
