# Chat agent discovery and manifest freshness

The Kitchen manifest is a derived snapshot, not the authoritative agent roster.
The reader rejects snapshots older than 10 seconds or predating the configuration
mtime. Keep these guards: replaying a pre-mutation roster can resurrect removed
agents in the UI.

## Failure reproduced

Before this fix, the chat server page converted a rejected manifest into an empty
agent array. ChatClient then rendered "No agents found — the Kitchen manifest may
be missing." This also happened with a present, valid manifest containing agents,
while the live agents endpoint returned a populated inventory. HTTP no-store
headers did not prevent it: the faulty empty state was freshly server-rendered.

The shell's background manifest request can regenerate the snapshot, but it does
not replace the chat page's already-rendered agent props. Restarting or refreshing
the manifest alone therefore cannot guarantee a stable chat roster.

## Repair

Chat retains the fresh-manifest fast path. If the snapshot is unavailable,
rejected, empty, or contains malformed agents, it uses the same uncached
`openclaw agents list --json` discovery as the agents endpoint. Invalid or failed
discovery produces an explicit unavailable state with a full-page GET retry;
it is never represented as an empty roster. Command diagnostics are not exposed.
A genuinely empty authoritative inventory retains a distinct empty state.

No freshness guard, lifecycle command, runtime lease, or installed configuration
is changed. This does not repair an inactive plugin runtime; that remains a
separate cause that the unavailable state now distinguishes.

## Regression coverage

`src/lib/__tests__/chat-discovery.test.tsx` exercises the real manifest reader and
chat server page with mocked filesystem/CLI boundaries. Advancing the clock from
a fresh snapshot to 10,001 ms reproduces the old empty roster and proves fallback
keeps the roster populated after the fix. Tests also cover config-newer-than-
snapshot deletion safety, missing/corrupt manifests, malformed CLI output,
confirmed empty inventories, and failure/retry rendering without diagnostic leaks.

For an installed version without this fix, the supported derived-cache refresh is
`openclaw recipes kitchen-manifest`, followed promptly by reloading Chat. This is
only a temporary workaround: the 10-second rejection remains. Do not recreate
agents or restart the Gateway merely to address this empty-state symptom.

## Shared loading follow-up

See [Shared inventory loading](inventory-loading.md) for the source-validated stale
inventory path and coalesced refresh now shared by Agents, Recipes, Chat and APIs.
