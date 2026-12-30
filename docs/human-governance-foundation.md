# Human Governance Foundation

Status: architecture baseline for the next governance increment  
Target: SCAD core, research review, production review, publication workflow  
Principle: preserve the existing approval ledger and review protocol; extend them into one explicit governance control plane.

## 1. Decision

Human Governance is a cross-cutting control plane, not another pipeline stage and not a UI-only approval screen.

It defines:
- which actions an AI/system process may perform;
- which actions require a human decision;
- what exact artifact and dependency state the decision applies to;
- how decisions are recorded, audited, invalidated and enforced.

The system may prepare proposals and execute explicitly permitted low-risk operations. It must not represent an automated disposition as human consent.

## 2. Existing foundation — reuse, do not duplicate

The repository already contains important governance primitives:

- `ApprovalLedger` stores human approvals bound to artifact and dependency SHA-256 signatures.
- `GOVERNANCE_WRITE_KEYS` and `ScopedMemory` isolate governance writes from production stages.
- `Pipeline` distinguishes `human` and `auto` authority; auto dispositions do not create human approvals.
- Interactive checkpoints prevent unapproved artifacts from silently flowing downstream.
- The browser research-review command validates session capability, exact local Origin, request identity, checkpoint version and proposal signatures.
- Decision receipts and run journals provide crash reconciliation and prevent duplicate decisions.
- Publication and revision flows already check freshness and existing approval state.

These mechanisms are the implementation substrate. Do not introduce a second approval database, a parallel decision journal, or a second signature algorithm.

## 3. Governance model

### 3.1 Three authority levels

| Level | Meaning | Examples |
| --- | --- | --- |
| System autonomy | Deterministic or AI work that does not commit an externally consequential decision | research, extraction, analysis, draft generation, validation |
| Human supervision | Human review of a proposal with the ability to request changes | source review, claim review, narrative review, visual review |
| Human authority | Explicit human decision authorizing a consequential transition | approve a reasoning handoff, release a publication, export or publish externally |

These are authority boundaries, not user roles. A future multi-user role system may assign permissions, but the first implementation must not invent a complex RBAC layer for a local single-operator product.

### 3.2 Action classes

Every consequential command must declare its governance class:

- `AUTONOMOUS`: safe internal computation; no human approval required.
- `REVIEW_REQUIRED`: creates or changes a candidate that must be reviewed before downstream use.
- `HUMAN_APPROVAL_REQUIRED`: commits a protected transition and requires explicit human approval.
- `HUMAN_ONLY`: an operation that only a human may initiate; automation cannot invoke it.

Initial mapping:

| Action | Class |
| --- | --- |
| Search, extract, score, verify, draft | AUTONOMOUS |
| Accept or modify a research/production checkpoint | REVIEW_REQUIRED |
| Approve reasoning-to-production handoff | HUMAN_APPROVAL_REQUIRED |
| Release/export a publication package | HUMAN_APPROVAL_REQUIRED |
| Change governance policy or revoke an approval | HUMAN_ONLY |

No action may infer its class from prompt text or UI visibility. The command declares the action; the policy layer evaluates it.

## 4. Enforcement architecture

```text
UI / CLI / API
      |
Application command
      |
Governance Policy (action + context + current state)
      |
      +---- DENY ----------------------> explicit error + audit event
      |
      +---- REQUIRE HUMAN DECISION ----> existing review/checkpoint flow
      |                                      |
      |                                decision receipt
      |                                      |
      +---- ALLOW --------------------------> domain operation
                                             |
                                      signature/freshness checks
                                             |
                                      domain journal / artifact
```

The policy evaluator must be deterministic and side-effect free. It returns a typed outcome such as `ALLOW`, `REQUIRE_APPROVAL`, or `DENY`, with stable reason codes. It must not call an LLM.

Enforcement belongs at the application command boundary and at the core domain transition that protects the invariant. UI disabling is a usability aid, never the security or integrity boundary.

## 5. Decision contract

A governance decision must bind to the exact proposal:

- stable decision ID and request ID;
- action and target resource;
- actor authority (`human` or `system`);
- decision (`approve`, `reject`, or `request_revision`);
- artifact signature and dependency signature;
- policy version / reason code;
- timestamp;
- optional human note and modification marker.

The existing stage approval record remains the source of truth for stage approval matching. New metadata should be added compatibly and only where the current journal/receipt can preserve it safely.

Important distinctions:

- A system/automatic decision is never a human approval.
- Rejection is a recorded disposition, not deletion of the candidate.
- An approval applies only to the signatures reviewed.
- Any artifact or dependency drift makes the approval unusable.
- A completed decision is immutable; correction is a new decision event, not mutation of history.
- A revoked or superseded approval remains visible in history and cannot authorize a new transition.

Do not claim a real-world identity from a local session capability. Until an explicit identity provider exists, record the strongest truthful local actor/session attribution available and label its trust boundary.

## 6. State model

Candidate lifecycle:

```text
DRAFT -> WAITING_REVIEW -> APPROVED
                    |         |
                    v         v
                 REJECTED   STALE
                    |
                    v
             REVISION_REQUIRED
```

The state is derived from the candidate, its signatures, decision history and freshness. It must not be independently editable as an unverified status flag.

A stale approval is not deleted. It is retained as historical evidence and excluded from authorization.

## 7. Non-negotiable invariants

1. No protected transition without an applicable human approval.
2. Approval must match both artifact and dependency signatures.
3. Automated approval must never be stored or displayed as human approval.
4. Production code cannot write governance state outside the governance write scope.
5. Review commands re-read current state before committing a decision.
6. Duplicate/replayed requests are idempotent; conflicting replays fail closed.
7. Rejection never silently deletes evidence, candidates or history.
8. UI state never grants authority.
9. Policy evaluation is deterministic, testable and independent of LLM output.
10. Every denial and consequential decision has an inspectable reason and trace.

## 8. Incremental implementation plan

### Phase A — policy contract
- Implemented in `src/core/governance/policy.ts` with typed actions, outcomes,
  reason codes, context and policy contracts.
- The pure evaluator uses an exhaustive action-class mapping and fails closed on
  unknown actions, malformed input and invalid policies.
- Tests cover every action, human and automated authority, approval matching,
  signature drift and invalid context.
- Approval evidence is a read-only snapshot shaped around the existing
  `ApprovalAuthority`; `ApprovalLedger` remains the approval source of truth.

Phase A defines and tests the policy boundary. Phase B wires it into the
application commands and core transitions that enforce approvals.

### Phase B — command enforcement
- Implemented at the core `Pipeline` checkpoint, browser checkpoint decision/resume,
  production revision and publication approval/export boundaries.
- Unknown checkpoint actions, automated approvals, changed signatures and incomplete
  approval records fail closed. Rejected pipeline candidates remain available for review.
- CLI pipeline execution and browser checkpoint commands evaluate the same policy and
  reuse the existing `ApprovalLedger` and run receipts.

Human identity still comes from the existing local review boundary. The policy contract
does not independently authenticate an operator or add multi-user roles.

### Phase C — decision/audit unification
- Implemented as a read-only `GET /api/projects/:id/governance/history` projection over
  checkpoint receipts/run journals, the current `ApprovalLedger`, and publication versions.
- Normalizes event names, action, authority, signatures, local actor attribution, request IDs,
  freshness/reconciliation status and source references without rewriting existing records.
- Matching checkpoint receipts and ledger entries appear as one event with all source references.
  Historical records without stored policy metadata report `policyVersion` and `reasonCode` as
  unknown (`null`), rather than inferring values after the fact.
- The projection reports its coverage: the ledger retains only the latest record per stage,
  while checkpoint receipts and publication decisions retain their existing histories. It is
  never a second source of truth and does not repair interrupted decisions.

### Phase D — operator experience
- Add a governance view showing pending decisions, exact proposal signatures, dependencies, freshness, decision history and reasons.
- Make approve/reject/revision actions explicit and confirm the target content.
- Clearly distinguish system-generated, human-reviewed and human-approved states.

### Phase E — publication boundary
- Require an applicable human approval for release/export.
- Bind approval to the exact publication package and dependency signature.
- Re-check freshness immediately before release.
- Keep draft generation and internal preview autonomous.

## 9. Acceptance criteria

- An automated run cannot satisfy a human approval requirement.
- Changing an approved artifact or any consumed dependency invalidates the approval.
- A protected command cannot bypass policy by calling the domain operation directly.
- CLI and browser produce the same policy outcome for equivalent state.
- Crash/retry behavior preserves the existing idempotency and receipt guarantees.
- Historical decisions remain inspectable after rejection, revision or staleness.
- Existing research-review and publication tests continue to pass.
- New policy tests cover allow, approval-required, deny, unknown-action and stale-state cases.

## 10. Explicit non-goals

- No autonomous agent loop that can approve its own output.
- No blockchain or external notarization requirement.
- No speculative enterprise RBAC/organization hierarchy in the local product.
- No second event store or replacement of the current memory/journal model.
- No claim that a heuristic confidence score is a human decision.
- No silent migration that upgrades old auto dispositions into human approvals.
