import { NextResponse } from "next/server";

// No unlocked escape hatch from the shared ticket lifecycle service.
export async function POST() {
  return NextResponse.json(
    { ok: false, error: "This operation is unavailable until the shared ticket lifecycle service supports it. Preserve the ticket and use a reviewed lifecycle transition." },
    { status: 409 },
  );
}
