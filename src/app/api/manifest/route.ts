import { NextResponse } from "next/server";
import { readInventoryManifest as readManifest } from "@/lib/inventory-manifest";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const manifest = await readManifest();

    if (!manifest) {
      // Shared refresh could not produce a source-valid snapshot.

      return NextResponse.json({ ok: false, error: "Manifest not yet generated" }, { status: 503 });
    }

    return NextResponse.json(manifest);
  } catch (err: unknown) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
