import { describe, expect, it, vi, beforeEach } from "vitest";
import { GET } from "../manifest/route";
vi.mock("@/lib/inventory-manifest", () => ({ readInventoryManifest: vi.fn() }));
import { readInventoryManifest } from "@/lib/inventory-manifest";
const manifest = {
  version: 1 as const,
  generatedAt: new Date().toISOString(),
  teams: {}, agents: [{ id: "main" }], recipes: [],
};
describe("GET /api/manifest", () => {
  beforeEach(() => vi.mocked(readInventoryManifest).mockReset());
  it("returns the fresh shared inventory", async () => {
    vi.mocked(readInventoryManifest).mockResolvedValue(manifest);
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).agents).toHaveLength(1);
  });
  it("serves source-validated time-stale inventory without launching a second refresh", async () => {
    vi.mocked(readInventoryManifest).mockResolvedValue({ ...manifest, generatedAt: new Date(0).toISOString() });
    expect((await GET()).status).toBe(200);
    expect(readInventoryManifest).toHaveBeenCalledOnce();
  });
  it("returns 503 when shared generation cannot provide a valid snapshot", async () => {
    vi.mocked(readInventoryManifest).mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(503);
    expect((await response.json()).ok).toBe(false);
  });
});
