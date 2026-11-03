# Owned executable read diagnostics

Status: source construction candidate, 2026-10-10. Authority effect: none.
Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).

## Observed problem and claim ceiling

Snapshots223/224 retained byte-only package preflight failures with reason
`host.successor-binary-unreadable`; unchanged isolated/full retries passed.
The old guard discarded the underlying read step and OS error. This turn's
in-memory instrumented, content-free probe completed two whole fixed-byte checks;
its55-second deadline terminated the third unfinished check. It reproduced no
read error and establishes neither its cause nor a repair. No binary invocation
or source-file rewrite occurred in that diagnostic.

Ten initial fault regressions failed. In addition to absent diagnostic detail,
they demonstrated that a `closeSync` exception could escape with raw exception
text and replace the original digest-drift refusal.

## Implemented boundary

The existing inspector still uses one bounded descriptor, closed size bounds,
pathname/descriptor identity before and after reading, the exact digest, and
the existing fixed executable/mode/argv selection. Buffer size and guards are
unchanged. There is **no retry**, fallback, executable launch or activation.

Actual file-operation failures now retain a private, frozen projection containing
only schema, failing stage, a known OS error code or null, bytes read, no-binary-
invocation and no-authority markers. Stages distinguish pathname-before, open,
descriptor-before, read, descriptor-after, pathname-after and close. Paths,
content, environment and raw exception text are excluded. A private WeakMap
binds the projection to the actual error object; an arbitrary same-named error
or caller-owned field cannot supply it. It is not authenticated cross-process
history. Existing owner identity refusals preserve their original reasons.

Descriptor closure is attempted once. Closure failure never returns success
and cannot replace an earlier identity or read refusal. An OS close error leaves
release uncertain; no blind close retry or later identity lock is claimed.

The actual package CLI projects this owner diagnostic as
`executable_read_failure`, only when present, and preserves the existing
`native_process_started:false` preflight-failure boundary. Other guard consumers
retain their existing contracts; this unit does not claim all backend/catalog
subprocess errors now carry this projection.

## Source validation and identity

- Initial diagnostic regression:0/10pass,895.530821ms.
- Runtime/candidate/model-wire source regression:50/50pass,79,604.029279ms.
- Final focused diagnostic cases:11/11pass,1,102.593187ms; ten overlap that full
  run and the additional read-plus-close case contributes one unique case.
- Package/runtime-bundle/managed portable regression:38/38pass,47,089.894048ms.
- DSH reviewed graph plus finishing baseline:71pass/73tests/zero fail/two native
  skips,104,739.250336ms.

Unique coverage160pass/162tests/zero failures/two native skips, including twelve
new fault/package cases. The standalone actual package entry runs only Node and
patches its read operation; it reports EAGAIN/read/zero bytes with no private
text, no state writes and no backend start. Production spawn tests use recorders,
not Codex. Repeated measured fixed-byte checks pass unchanged. Those passes and
injected errors do not establish the earlier Windows-mounted read failure cause.
All owned processes are terminal and fixture scratch is removed.

Guard5,172bytes/SHAf731e0d955d0a61c97804b024f3ca582b6e6351a4da71967f530575cb8d8cb10;
package launcher5,392bytes/SHA2c2a022fa7102c06494f762959f2927e0b6fbaf0a3396e54fff2460253e5f03b.
Explicit compiled supplement selectionc192c575c172e1cfcd4020e1e88cf9037a930769d651288afc5ddfb429b2f838
joins those changed launcher bytes; minimum bundle52fb529e37cb9cd8d7c5cf68f32a527b67a5419e6a4af82cfcb58911db359ba0
and all frozen profile/release choices remain unchanged. No old selection is
relabelled or silently activated.

Copied974-file source closurec6695d1513f9ba66f5c05ff5374aff9ab58eb77397ce965af22101af3a5b13df
is measured before this report/ledger synchronization, not a current installer.
The copied source loads its owner-verified fixed context and finishing baseline;
35obligations/11decisions/fiveOPEN/productqualifiedfalse remain.

[Separate read225 review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-read225.candidate.json)
retains intent223's exact cumulative deltas against the same217parent except the
explicit new guard bytes. Prior223review0bfb12b7d5f092da179c9f36cd2d35b84524cc56c1d8d9641e39fe21f2fa0472
is unchanged. New review625142a6f098f9b19967aa18e12100ebe71bcff0008db0193450194cccf63344;
material9065def1bb50269bd158646a38a1fc80171867386cea6b2f730b838ae83caf70.
Actual399pins/225modules/665imports/3,446,649literal bytes/523packages/25,509files/
224,470,900packagebytes/14native files verify withzero graph writes/download.
Native files were hashed, not loaded; callback origin unproved, serving graph
lock not established, qualification unqualified. Frozen defaults remain retained.

## Task Session Result

- Task/result: dependable owned package startup diagnostics; PASS for this
  bounded source task, not the original intermittent fault or whole product.
- Decisions: closed owner-origin diagnostic, primary error preservation, no
  retry; separately reviewed exact shared-source delta, no default repin.
- Context pack: standardten selector groups/249 selected excerpt lines, strict
  coverage; guard, backend/catalog rejection, package entry/copy, exact DSH
  review/derivation, source tests, roadmap and completion ledger.
- Handoff pack: none; strict coverage pass; fallback none; local native-inline,
  no delegated adapter. Experiment harness:not applicable to reusable sigils.
- Gate verdict: standing exact owner source authorization/current four targets,
  not a CLI grant. Request169route36a76aac18bc76771aec988e0967d17885526ebb878fd6077829d3fd4d11fc78;
  context4a9917acb7a408b2aa4189c88c90ae45b013ef2cc2c781f214e1ab01ed68aace;
  effectc972de42985de86b1f36ac13d7a6ce26de0f1bed6d39e9aa5440ca29f7053125.
- Files updated: guard/runtime tests, package entry/tests, separate DSH review/
  source regression, this report and finishing ledger. Existing dirty work
  preserved; no commit/push, installer/native build, model/GUI/native/backend
  launch or activation. Approval218 remains consumed.
- Synchronized records: completion ledger Snapshot225. Validation above;
  syntax/selected whitespace checks pass, owning scope remains source-only.
  A link diagnostic initially used the config directory for the package-owned
  review references and reported two missing paths. The package-root convention
  retained from223 resolves both unchanged references; the review verifier itself
  checks bounded reference text, not document existence. Both report links resolve.

## Open Questions

- Capture an actual recurring mounted-file failure's closed diagnostic before
  choosing a repair. Passing retries, injected faults and timeout do not explain it.
- Decide whether other catalog/gateway error projections need the same typed
  detail; do not assume it already crosses those process boundaries.
- Portable verified semantic owner/provider packaging still needs its unresolved
  separate source scope. No private verification mark or approval is fabricated.
- Full-feature successor composition, actual intent interpreter, full plan/
  requirement and feedback trust, record-only Observe and supplied-evidence
  Evolution remain in the same finishing scope.
- Native owned-client/writer/context/tools/questions/history/recovery, current
  Linux/Windows artifacts/installers, all seven native UI journeys and numeric
  resources remain unqualified. Whole B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/sevenUI/
  fiveOPEN is retained; owned Codex first, stock Desktop separate, Observe
  inactive, supplied evidence first, TUI retired, security/Q last, activation separate.
