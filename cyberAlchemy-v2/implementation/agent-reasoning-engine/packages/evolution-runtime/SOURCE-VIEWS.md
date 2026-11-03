# Evolution product source views

The product profile owns source selection. This document describes packaging,
not operational admission,enabled services or an installed release.

## Supplied-evidence source view

`evolution-supplied-evidence-source` is an optional,disabled candidate extension
view of this existing package. It uses the same package name/version,paths,
durable owners,validators,registry and supplied-evidence profile. There is no
copied runtime,new executor,new state owner or replacement package.

Its explicit seed files are the coordinator,kernel,read-only observers,
supplied-evidence profile,closed disabled registry,policy schema,package identity
and this document. The explicit storage library entry is also selected so the
owning manifest's `./research-storage` export resolves. Its existing local
library dependencies are retained unchanged;its development canary CLI,tests,
plans and archived research are not selected by that export. Importing the
library does not construct a storage owner or run its canary.
The normal product closure follows their local imports and
literal asset references. Missing declared seeds fail;path escapes,duplicate
seeds,non-file seeds and excluded seeds refuse. Unselected Core does not need
this optional package. Source selection never starts work or enables a cycle.
Seed files must be regular files,not symlinks;even a contained absolute link
would otherwise retain the original checkout path in an extracted package.
Every literal package export target,including every conditional/fallback branch,
must be a regular file in the actual selected closure. Dangling,redirected,
escaping or unsupported pattern exports refuse before distribution copying.
New manifest exports do not silently expand the explicit source view;their
owners must select the needed source or revise the source-view contract.

The finishing source view now explicitly lists two `export_source_files` for
the public storage entry: `research/g03-beam-r1/managed-event-runner-v1.mjs` and
`research/g03-beam-r1/managed-event-reader-v1.mjs`. Their original bytes are
retained; this is a bounded library-export closure, not selection of the whole
research component, a campaign, a research CLI, archived evidence or a provider.
No directory sweep or automatic export-driven repin occurs. Importing these
exports does not invoke the runner, construct storage or contact a model.
The historical statement that the `research/` directory is wholly absent is
superseded only for these two explicit library sources. Test-source seeds remain
separate and require `test_sources:true`; runtime source selection never runs
them or enables a cycle.

The canonical `package.json` is copied byte-for-byte,not projected or repinned.
Its npm scripts describe full development checkout commands,not installed
source-view commands. In this view `npm test`,`hypothesis-canary`,
`interaction-learning`,`review:cycles` and `storage:canary` are unsupported:
their command/test/fixture files are intentionally not shipped. Use the shipped
`bin/coordinate.mjs`,`bin/kernel.mjs`,`bin/observe.mjs` and
`bin/observe-gateway-signals.mjs` through their explicit contracts. This
distinction is not permission to execute an arbitrary library function or
activate research;the selected release still validates supplied evidence only.

Shared library code still includes historical research projections and the
existing broad `index.mjs` exports. Several are pinned by DSH. They are retained
as dependencies,not advertised first-release research execution. This view is
not a sandbox or a restriction on what arbitrary code importers can call.
New-research/benchmark campaign CLIs and full-package test/fixture directories
are not selected merely because they share the package directory. Supplied
validation still uses its explicit execution profile and existing admission,
lease,budget,domain-validation and settlement checks. All registry definitions
remain disabled candidates. Ordinary serving remains disabled/Off.

### Explicit supplied-evidence operational selection

`src/operational-selection-v1.mjs` adds a bounded, explicit per-owner/root/cycle
selection without changing the canonical disabled definitions or their pinned v1
protocol bytes. Its record carries the exact definition and execution-profile
digests, a user decision reference and content digest. This is local operator input,
not a signed authorization, an ARE approval receipt or permission to activate.
No source change creates a selection in an installed root.

`coordinate.mjs` accepts `--operational-selection <absolute-private-file>` with
`--owner-digest <sha256>` and the existing supplied-evidence `--profile`. Optional
`--selection-digest <sha256>` pins the exact selection across a caller delegation;
the managed `prepare-supplied-evidence` entry always supplies that pin. It accepts
the same explicit selection-file flag and derives its expected owner from the
existing private workspace/state ownership contract. Construction and operational
selections cannot be combined. Absence still refuses disabled definitions.

Preparation persists the selection in the existing evidence binding and its digest
in the existing plan, but does not admit a phase or start execution. Ordinary
selected kernels keep `require_enabled:true`. Only the exact disabled-definition
refusal can be qualified for the selected supplied-evidence coordination operations;
all other v1 failures and existing phase/domain/lease/resource/settlement checks stay.
Read-only observers may describe retained selections without activating them.
For decision provenance, limits and remaining questions see the repository's
`development/agent-reasoning-engine/planning/ARE-EVOLUTION-OPERATIONAL-SOURCE-SCOPE-2026-10-15.md`.

## Full development package

`evolution-runtime` remains research/development-only. Selecting the full
package,alone or with the source view,requires `development:true` and includes
its broader source/test surface subject to existing exclusions. It has not
been promoted by the optional source view. Component IDs name selections;
they do not redefine the package's domain meaning or grant authority.
The full selection also requires its real research entrypoints. A reduced
source-view extraction refuses full research selection even in development
mode;directory presence alone cannot claim the omitted source surface.

## Native builder composition

Both Companion builders now use one Core-owned explicit source-options
constant: supplied-evidence source view,DSH adapter and unregistered MCP server.
The native app/orb and Node binaries are still separately staged by their
existing builders. Source receipts identify mode,selection and locked DSH
install obligations. No implicit npm installation or download is performed;
DSH dependencies are not vendored by source assembly. Native build/installed
qualification,signing,activation and global registration remain separate.

## Open Questions

The whole finishing ledger owns remaining installed composition,DSH dependency
installation/patch identity,profile startup,semantic interpreter,whole-stack
resource limits and failure recovery,seven native/installed UI journeys,final
security and successor qualification. Narrowing public library exports would
require coordinated DSH successor-source qualification,not silent repinning.
This source view is not that API/security isolation or operational approval.
