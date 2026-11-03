# Product diagnostic display contract

Status: source implementation and bounded browser validation; not installed
desktop acceptance. Authority effect: none. Owner: Companion read model.

## Evidence card: native product projection

Source: [HealthSnapshot and project_product_snapshot](../src-tauri/src/main.rs).
The native projector owns the thirteen `are.companion-health/v1` fields. Its
output has effect `none`, status PASS or FAIL, bounded nonempty metadata,
boolean runtime match, counts from arrays of at most 128 entries, no more than
32 bounded findings, and a 64-hex closure digest (null only for FAIL). PASS has
no findings; FAIL has at least one. The UI adds safe-integer timestamp checks;
existing freshness checks still own observation age. This is read validation,
not a new runtime policy or authority source.

Claim class: deterministic display-boundary guard. Native ownership and local
fixtures justify refusing incompatible reads before adopting their fields.
No cognitive, market, usability or accessibility score is inferred.

## Journey and fixtures

Actual dashboard assets are exercised with a local, explicitly synthetic native
bridge. A fresh diagnostic passes, an incompatible read removes the current
health claim, prior values remain only as last seen, and a fresh compatible read
recovers. A legitimate FAIL remains an observed diagnostic failure rather than
an unreadable source. Other sources retain their independent read status.

The unit matrix includes absent/claimed authority, unexpected fields, status
and finding contradictions, boolean/count/digest/metadata violations and an
invalid timestamp. A false-positive guard accepts bounded Unicode metadata,
uppercase hex, and a genuine runtime mismatch without inventing additional
policy. Browser checks include malformed roots, keyboard rereads, narrow layout,
read-only bridge commands, and recovery. Existing browser journeys cover all
seven screens separately.

## Validation and output contract

Results and source identity are recorded in the
[completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
The opt-in test is [product-health-contract-browser.test.mjs](../test/product-health-contract-browser.test.mjs).
It uses existing cached Playwright and Chromium, never downloads a browser or
opens a visible application. With both `ARE_PLAYWRIGHT_ROOT` and `ARE_CHROMIUM`
unset, it explicitly skips; a skip is not browser proof. Optional
`ARE_PRODUCT_HEALTH_EVIDENCE` names a fresh output directory; existing output is
never overwritten.

UX Evidence Validator mode: validate-interface/report. The generated report
separates deterministic failures, screenshots requiring review, and human/native
residue. It includes metadata, findings, console/network events, limited DOM
semantics, ARIA snapshot, screenshot, layout measurements, interaction trace,
and residue ledger under `evidence/output/playwright/ux-validator/`.

No automated DOM check proves full accessibility. No synthetic read proves
installed/native OS behavior, floating icon interactions, resource limits,
service readiness, current-session control or live Evolution. The selected
Evolution scope remains supplied-evidence validation first; Observe is inactive
and does not apply lessons or authorize automatic research.

## Open Questions

The parent roadmap owns native Linux/Windows, assistive-technology and real-user
qualification, operational profiles, resource budgets, security and release.
Reusable UX validator promotion needs its own calibrated fixture corpus and
review; this bounded contract test does not promote that seed skill.
