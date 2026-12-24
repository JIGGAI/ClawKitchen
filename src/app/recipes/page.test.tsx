import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("next/cache", () => ({ unstable_noStore: vi.fn() }));
vi.mock("@/lib/openclaw", () => ({ runOpenClaw: vi.fn() }));
vi.mock("@/lib/inventory-manifest", () => ({ readInventoryManifest: vi.fn() }));
vi.mock("./recipes-client", () => ({ default: ({ initialOpenCustomTeam }: { initialOpenCustomTeam: boolean }) => <div data-open-custom-team={String(initialOpenCustomTeam)} /> }));
import { readInventoryManifest } from "@/lib/inventory-manifest";
import { runOpenClaw } from "@/lib/openclaw";
import RecipesPage from "./page";

beforeEach(() => {
  vi.mocked(readInventoryManifest).mockResolvedValue({ recipes: [{ id: "fixture", name: "Fixture", kind: "team", source: "builtin" }], agents: [] } as unknown as NonNullable<Awaited<ReturnType<typeof readInventoryManifest>>>);
  vi.mocked(runOpenClaw).mockReset();
});
it.each([
  ["1", true], ["true", true], ["0", false], ["false", false], [undefined, false], [["1"], true], [["1", "false"], false],
] as const)("awaits Next searchParams and preserves createCustomTeam=%j behavior", async (value, expected) => {
  const searchParams = Promise.resolve({ createCustomTeam: Array.isArray(value) ? [...value] : value }) as Promise<Record<string, string | string[] | undefined>>;
  const html = renderToStaticMarkup(await RecipesPage({ searchParams }));
  expect(html).toContain('data-open-custom-team="' + expected + '"');
  expect(runOpenClaw).not.toHaveBeenCalled();
});
it("accepts omitted searchParams for direct server rendering", async () => {
  expect(renderToStaticMarkup(await RecipesPage({}))).toContain('data-open-custom-team="false"');
});
it("does not read query fields before the Promise resolves", async () => {
  let resolve!: (value: Record<string, string>) => void;
  const searchParams = new Promise<Record<string, string>>(r => { resolve = r; });
  let settled = false;
  const rendering = RecipesPage({ searchParams }).then(page => { settled = true; return page; });
  await Promise.resolve();
  expect(settled).toBe(false);
  resolve({ createCustomTeam: "true" });
  expect(renderToStaticMarkup(await rendering)).toContain('data-open-custom-team="true"');
});
