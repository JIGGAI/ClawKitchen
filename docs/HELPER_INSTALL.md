# Ticket helper artifact ownership

The generic file editors no longer write scripts/ticket-transition.py,
scripts/operational_policy.py or any scripts/.ticket-helper content. Their existing
shared workspace guard returns HTTP409 with a Recipes helper-install instruction.
This reservation applies even before initialization, to prevent the generic writer
from racing first publication. Ordinary scripts and role documents are unchanged;
GET remains available for inspection.

Use the paired, reviewed Recipes helper-generation-v1 installer, not generic PUT,
for supported generation publication. It validates expected digests, stages both
modules, fences managed consumers before import and commits a single generation
pointer. This Kitchen change supplies no installer endpoint, permission escalation,
raw-write fallback or maintenance authority.

The Recipes installer deliberately refuses unfenced legacy launchers. Existing
teams with unmanaged helpers still require a separately reviewed legacy-adoption procedure;
removing a helper to trick initialization is not supported. Do not pause role loops
or lift operational holds based on this editor guard. Both changes require normal
review, release and separate installation authorization.

Tests: src/lib/__tests__/helper-install-editor.test.ts checks only direct validator
contracts in isolated temporary directories; it performs no live API writes.

Both agent and team GET routes use separate read-safety validation (root,
containment, link checks and canonical-ticket routing remain enforced). Installer
ownership is a write restriction, not a read restriction. PUT still uses the
shared generic-writer reservation. Mock-context route contracts exercise GET and
PUT against temporary fixture files; no live requests or API writes are made.
