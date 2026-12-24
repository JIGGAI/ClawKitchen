# Ticket lifecycle integration

Kitchen is an HTTP/UI adapter, not a second transition-policy engine. Assignment and lifecycle are separate: assigning a worker reserves queued work without activation; assigning Lead in testing stays testing. Explicit moves carry optional owner/actionability. The service owns Implementation Owner, per-role active WIP, reactivation/reassignment checks, and canonical ticket identity.

## Required backend

Every ticket mutation requires Recipes ticket-mutation-v1 and the compatible generated team helper. Kitchen negotiates capabilities on each request (no stale positive cache), then calls:

    openclaw recipes ticket-service --team-id <id> --contract ticket-mutation-v1 --request-json <JSON>

Commands use argv, not shell interpolation. The service resolves team main to the configured personal workspace. Kitchen uses that same configured workspace for read-only ticket discovery. The service rechecks identity and revisions under its shared board lock: TEAM/shared-context/.ticket-board.lock. Kitchen never takes a second lock around the subprocess.

Supported operations: capabilities, read, assign, move, comment, replace, create. Recipes must advertise assignmentPreservesLane, optimisticRevision and guardedDone. Responses must match contract, operation and team, with the canonical ticket path, content and exact content revision. Old/missing/incompatible service/helper fails closed; there is no direct-write fallback. A malformed mutation receipt is an uncertain outcome: reload before retrying, never automatically replay it.

## HTTP and editor

- Both legacy and team-scoped assignment routes forward owner only, never laneByOwner/defaultLane.
- Move routes forward explicit to/owner/actionability, never completion or admission override flags. The UI offers explicit transition-owner and actionability fields, including same-lane reactivation. QA handoff requires selecting test as transition owner; the adapter does not silently infer it.
- Comments are additive CAS operations with author as a display label, not authenticated review authority. Comment headings from both the service and legacy UI remain readable.
- Canonical ticket GET through /api/teams/file returns revision. PUT requires expectedRevision; absent/invalid revision returns 428. Explicit null requests new backlog creation; arbitrary existing file edits cannot silently create a moved-away ticket. The UI preserves the loaded revision bound to team and path, updates it after success, and surfaces conflicts instead of replaying stale content.
- The service restricts replacement to body editing, protecting lifecycle/admission/delivery identity and existing evidence. Review evidence is not rewritten through the generic editor.
- Generic non-ticket file writing remains supported. Team file lane paths delegate to the service; agent file editors refuse canonical ticket storage and direct users to the team ticket editor. Team/agent context validation checks root identity, not just child names. Team, agent and all memory mutation modes reject stable symlinks (including roots/ancestors) and hardlink aliases through the common path guard. Team identifiers are validated before resolving paths.
- Generic Done is synchronizer-owned, including non-code work; Kitchen does not invent a code PR requirement or bypass closeout. Code, operational/no-PR and parent closeout policy remains with the reviewed backend.
- Delete and move-to-goals return 409 and their UI controls are disabled until a supported shared lifecycle contract exists. They previously removed canonical tickets outside the board lock.

## Authoritative board reads

Before filesystem board discovery, Kitchen checks the shared pending journal. If present, it requests a canonical read through the supported Recipes service, which performs recovery under its own lock; Kitchen never reimplements undo or acquires a recursive lock. An unsupported, malformed or unrecoverable journal is a visible unavailable state, not a successful empty/Done board. Directory listings and per-ticket inode/size/mtime/ctime are checked again after reading, with journal checks around the snapshot. A racing state is refused rather than silently displayed. Detail reads also check content stability and the journal; all four board/detail views display an explicit read-error state. Canonical filename discovery accepts four or more digits, including 10000, and refuses duplicate numeric identities.

Move success must match the exact requested destination path and Status, as well as team, operation, ticket identity and content revision. A wrong-lane or inconsistent response is uncertain and never automatically replayed.

## Limits and rollout

No agent turn is dispatched by Kitchen assignment or a lane change. Workflow-runner admission/dispatch belongs to Recipes. Busy-owner rework must be explicitly queued in backlog (preserving Implementation Owner); an in-progress request cannot preempt another active ticket or silently relax WIP. No capability-success claim implies live helpers were upgraded.

All ticket mutations now require the guarded backend even for a personal/legacy board. Such a board remains read-only for mutations until compatible helpers are provisioned through reviewed Recipes setup. Deploy the reviewed Recipes service and generated helpers before enabling this Kitchen release; do not restore old unlocked routes as a workaround. Filesystem writers outside the participating service/helper contract are not made transactional by this change. Generic file alias checks reject stable links but are not a security boundary against a local process concurrently replacing filesystem ancestors. Intentionally linked workspace roots are refused; use an unlinked configured root rather than relying on an alias. Filesystem snapshot checks detect cooperative transaction races; they are not a substitute for controlling uncooperative privileged writers.

## Verification

Full tests and coverage require CK_RECIPES_SOURCE pointing to an independently reviewed Recipes checkout. Both integration suites are mandatory: a missing checkout fails rather than skipping. After static approval of both repositories, use:

    NODE_ENV=test CK_RECIPES_SOURCE=/absolute/path/to/reviewed/ClawRecipes npm run test:run

These suites bundle the supplied service into a temporary directory, provision helpers from its bundled development-team recipe, and route Kitchen calls into that real backend using disposable team workspaces. It never invokes the installed OpenClaw CLI, dispatches an agent, or edits a live team. Run against an exact reviewed Recipes commit and record it. CI provisions Recipes commit 1c5d0e6265d1a5d370d57521e60af54f7a967220 outside the Kitchen test-discovery root and sets CK_RECIPES_SOURCE. The public exact commit must be accessible; provisioning refuses unavailable or mismatched revisions without falling back. The provisioning subprocess uses an empty Git home/config environment, and only fixture-location variables are exported job-wide. Verification HOME/config and NODE_ENV are scoped to individual CI steps. Release-check uses one isolated HOME/config with test mode for tests and production mode for build/package/import/consumer verification; it does not suppress repository hooks. Dependency provisioning is a required release/CI gate, not permission to use a live workspace. Guard contracts use synthetic filesystem metadata and route refusal spies rather than constructing alternate-writer reproductions. They verify guard decisions and rejection propagation, but do not claim end-to-end equivalence to private historical reproduction evidence.

Release remains the existing reviewed-version Publish workflow: lint/tests, Next production build, packaged runtime/clean-consumer checks, exact archive, then owner-authorized publication and activation. Local source edits and local builds do not update an installed OpenClaw generation. Independent QA and a PR precede any release; this implementation does not activate plugins or migrate live helpers.
