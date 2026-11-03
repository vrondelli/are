# ARE

Private source repository for the Agent Reasoning Engine, imported from the current CyberAlchemy v2 working tree on 2026-11-03. This repository starts with one fresh commit and preserves the original checkout.

The existing ARE standalone-distribution builder selects the source, dependencies, policy bundles and test fixtures. Its complete declared development selection includes Core, adapters, Companion, MCP and the Evolution development source view. Components keep their original maturity and disabled/optional status; copying their source activates no services.

The `cyberAlchemy-v2/` directory prefix is intentional. ARE packages, tests and source-bound policy/context references rely on that relative layout.

- [Runtime source and package documentation](cyberAlchemy-v2/implementation/agent-reasoning-engine/README.md).
- [ARE product identity and intent](cyberAlchemy-v2/agent-reasoning-engine/README.md).
- [Evolution source-view boundaries](cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/evolution-runtime/SOURCE-VIEWS.md).
- [Import provenance, selection and per-file hashes](SOURCE-IMPORT.json).
- [Local verification and its limits](VERIFICATION.json).

## Check the source checkout

Use Node 26.8.1, as declared by the source package:

```sh
cd cyberAlchemy-v2/implementation/agent-reasoning-engine
node bin/are.mjs doctor --json
```

The working source retains version `0.10.0-rc.1`; it is a later mutable prototype, not the historically frozen Candidate 020. The exported policy/context bundle allows core checks to run independently of the original checkout. Imported parent-workspace documents are source-bound context, not a claim that this snapshot has newly admitted authority.

Installed runtimes, node_modules, caches, real operational state, credentials and historical campaign output are excluded. Required protocol fixtures and configuration lineage remain. The canonical source profile also excludes archived research scripts and frozen-candidate tooling; commands that require those omitted surfaces are unsupported here. The initial Git history contains only this cleaned selection.

Optional DSH dependencies retain their lockfile and explicit `npm ci --ignore-scripts` installation contract. Native builds use the selected `tools/toolchain` launchers and need their separately installed toolchain. Bootstrap and diagnostic source is included, but no compiler/runtime download, native build, provider request, host activation or CI workflow is run by this import.

## Open Questions

Full optional-adapter and native installed qualification, the complete development regression matrix, live provider/model validation and historical campaign reconstruction have not been performed for this repository. Internal documents may refer to parent research or evidence intentionally omitted by the source profile; retained historical reports are not fresh test results.
