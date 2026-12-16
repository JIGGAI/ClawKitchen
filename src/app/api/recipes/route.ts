import { NextResponse } from "next/server";
import { runOpenClaw } from "@/lib/openclaw";
import { readInventoryManifest as readManifest } from "@/lib/inventory-manifest";

export async function GET() {
  // Fast path: read from manifest
  const manifest = await readManifest();
  if (manifest?.recipes?.length) {
    return NextResponse.json({ recipes: manifest.recipes, stderr: "" });
  }

  // Fallback: subprocess call
  const result = await runOpenClaw(["recipes", "list"]);
  const { stdout, stderr } = result;
  if (!result.ok) return NextResponse.json({ error: "Failed to list recipes", stdout, stderr }, { status: 500 });
  if (stderr.trim()) {
    // non-fatal warnings go to stderr sometimes; still try to parse stdout.
  }

  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return NextResponse.json({ error: "Failed to parse openclaw recipes list output", stderr, stdout }, { status: 500 });
  }

  if (!Array.isArray(data)) return NextResponse.json({ error: "Recipe discovery did not return an array", stdout, stderr }, { status: 500 });
  const list = data;
  return NextResponse.json({ recipes: list, stderr });
}
