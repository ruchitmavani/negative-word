import { NextResponse } from "next/server";
import { listAllSessions } from "@/lib/agent-sessions";

export const runtime = "nodejs";

// GET /api/live-view/sessions[?status=READY]
// Lists all AgentCore browser sessions in the account/region (paginated),
// flagging which ones this app is tracking.
export async function GET(request: Request) {
  const status = new URL(request.url).searchParams.get("status") ?? undefined;
  try {
    const sessions = await listAllSessions(status);
    return NextResponse.json({ count: sessions.length, sessions });
  } catch (err) {
    console.error("Failed to list sessions:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list sessions" },
      { status: 500 },
    );
  }
}
