# Exclusive complete installer publication

Status: source-only Linux filesystem verification, 2026-10-10. Unqualified.
Owner: finishing roadmap operations/recovery (O/R), milestone 4; not release
approval or installation. Parent: [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#snapshot-204--exclusive-complete-installer-publication-2026-10-10).

## Gap and implementation

The Windows builder checked output absence before a long build, but its final
ordinary file copy could replace another writer's installer or expose an
incomplete final copy. Node documents that ordinary copies overwrite existing
destinations and do not guarantee atomicity; COPYFILE_EXCL alone refuses an
existing destination but does not make a copy atomic.
[Official Node file-copy contract](https://nodejs.org/api/fs.html#fscopyfilesyncsrc-dest-mode).
Linux already used a private completed copy and exclusive hardlink; this unit
preserves that behavior while sharing and testing it across both builders.

[Shared publisher](../scripts/publish-installer.mjs) now:

- Refuses same-path input/output, existing outputs (including dangling symlinks),
  and empty, nonregular or symlink sources.
- Hashes a bounded regular source, copies only into its own private sibling
  directory with COPYFILE_EXCL, then checks complete-copy bytes/hash and stable
  source identity. Hashing uses a fixed 64 KiB buffer and declared source length;
  it does not chase a growing source indefinitely.
- Creates the final name with an exclusive hardlink, never an overwrite, rename
  replacement or copy-to-final fallback. Another writer's file/directory is
  preserved; unsupported hardlinks fail closed. Cross-filesystem source copies
  remain private; the final link stays in the destination filesystem.
- Returns byte count/SHA-256/method with qualification=unqualified and
  authority_effect=none. This is artifact identity, not signing or release proof.
- Removes only its own private staging. If cleanup fails after publication, it
  throws installer.publication-cleanup-failed with the complete-output receipt
  and cleanup error code; the output is preserved. If publication already failed,
  cleanup diagnostics accompany that original failure.

The [Linux builder](../scripts/build-linux.mjs) still validates the compressed
staged .deb before publication and keeps locked/offline release builds. The
[Windows builder](../scripts/build-windows.mjs) still selects exactly one NSIS
setup executable. Both retain early output refusal and emit the publisher's
receipt. Existing bundle/source/dependency checks and diagnostic staging rules
remain intact. Neither builder was run for a new installer in this unit.

## Actual verification

Linux x64 / Node 26.8.1. The initial red run before publisher/builder wiring
failed all 15 new tests; final combined command terminated with exit 0:

```sh
node --test implementation/agent-reasoning-engine/apps/desktop-companion/test/installer-publication.test.mjs implementation/agent-reasoning-engine/apps/desktop-companion/test/linux-runtime-package.test.mjs
```

28 tests: 23 pass, 0 fail/cancel, 5 explicit archive-input skips;
3033.890535 ms. New publication suite: 15/15. Existing package checks: 8 pass,
5 skips. Physical tiny disposable files exercise complete output, existing/raced
file and directory preservation, dangling destination/source symlinks, empty/
directory/same-path source refusal, partial-copy failure, silent corruption,
source drift, unsupported hardlinks and cleanup failure after success. Source
checks bind both builders to the helper and preserve Linux offline assertions.
Owned fixture directories are cleaned; no actual installer is created.

All five source/test syntax checks pass. Six frozen ancestor/successor/release/
plan reference hashes are unchanged. Selected embedded runtime closure remains
945 files / def676c3c911ca54e29183adce09587aa78dde81814c3dde6bbd757ef10efe1e:
none of these five app build/test files is in that selection. This does not make
old physical installers current or qualify current builder/native binaries.

| Source | Bytes | SHA-256 |
| --- | ---: | --- |
| scripts/publish-installer.mjs | 4043 | 3dbfa61e7ff90dc6cbfe0acd366fb54e682f93f7768d06de6da5d64094d6e1cd |
| scripts/build-linux.mjs | 8184 | b2876a42f3c21451eb7774bc205fe252b9bd33191be7f8e0b33e18dbc3a78ab2 |
| scripts/build-windows.mjs | 15816 | 61c433ac46783e320e6b6fef79d0e820b04bd5fa84a7a4838686fc2cf000e20e |
| test/installer-publication.test.mjs | 7943 | 679e085786d7c7bc81dd36c3a1a1e22ed1e7efecd87ea5d7afc8c6e6f4b9e1aa |
| test/linux-runtime-package.test.mjs | 22647 | a2525dda668018601053a68cd4a97d111800d3dc7b0dd89d95030a7b72a0ba95 |

Read-only Windows Node --version probe terminated at the WSL transport boundary
with UtilAcceptVsock:273 accept4 failed 110, exit 1, before a version response.
No native Windows publication suite ran. The WSL handle's terminal state does
not prove absence of a Windows child. No restart, settings change, Windows
temporary fixture, GUI, installer, download or activation was performed.

## Scope, receipts and Open Questions

Task Session / Context Builder: seven selector-backed sources, strict coverage,
native-inline, no delegation; seven exact source/test/evidence/ledger paths.
Existing unrelated dirty builder changes are retained, not attributed wholesale
to this unit. Actual route receipt
2c635ea11007c6ad3c6e6ca0fc1a089b05e334d76588191f8051240d49db8aeb;
context result 787a769c88c5c8de8e74e57a7b9967f90d6bbdfa68b065b641eb9ce40b8cfc42;
effect result 7243cabe69b6dc74b1b97d3becb8a618e75380d2315925c80df97a537c2ae018.
Caller-carried assessments grant no effects or automatic chat control.

Native Windows filesystem/NSIS and current physical Linux/Windows artifact,
installed GUI/lifecycle/rollback/uninstall acceptance remain unproved. Hardlink
support must be tested on the selected deployment filesystem; fail-closed is
not universal filesystem portability. No adversarial same-user filesystem,
power-loss durability/fsync, signing, resource budget or final security claim.
All five milestones remain OPEN. Remaining whole-product questions belong to
the parent ledger/roadmap, including native UI/accessibility, semantic/uncertain
continuity, production learning/loss joins and historical Evolution failures.
Owned Codex first, Observe inactive, supplied-evidence-first Evolution, TUI
retired, security last, and separate Q/A remain unchanged.
