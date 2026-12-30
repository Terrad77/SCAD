# SCAD — Stellator Cognitive Architecture Driver

A modular pipeline for creating documentary film concepts using AI.  
The system chains research, evidence extraction, claims, hypothesis verification, fact-checking, narrative writing, and visual planning — all with schema validation, resumable checkpoints, and full source-to-shot traceability.

## Pipeline Overview

```mermaid
flowchart LR
    Q[Research Question] --> R[Research]
    R --> E[Evidence & Claims]
    E --> H[Hypotheses]
    H --> VF[Hypothesis Verification]
    E --> F[Fact-Check]
    VF --> N[Narrative]
    F --> N
    N --> V[Visual Planner]
    V --> S[Self-Check]
    S --> O[Output]

    style R fill:#dbeafe,stroke:#3b82f6
    style E fill:#dbeafe,stroke:#3b82f6
    style VF fill:#dcfce7,stroke:#22c55e
    style F fill:#fef3c7,stroke:#f59e0b
    style S fill:#fef3c7,stroke:#f59e0b
    style O fill:#dcfce7,stroke:#22c55e
```

### Evidence & Research Engine

The research stage is an engine, not a single prompt. It churns the raw question
through a closed loop of sub-stages:

```mermaid
flowchart TB
    P[Research Planner] --> SQ[Sub-Questions]
    SQ --> SEARCH[Search Provider]
    SEARCH --> ANA[Source Registry]
    ANA --> EXT[Evidence Extractor]
    EXT --> CLM[Claim Extractor]
    CLM --> CON[Contradiction Detector]
    CLM --> GAP[Research Gap Detector]
    GAP -->|follow-up round| SEARCH
    CON --> OUT[Research Bundle]

    style P fill:#dbeafe,stroke:#3b82f6
    style SEARCH fill:#fef3c7,stroke:#f59e0b
    style OUT fill:#dcfce7,stroke:#22c55e
```

Each sub-stage is backed by an LLM prompt with a **deterministic fallback**: if the model
output fails validation, the engine degrades gracefully to heuristic logic instead of
blocking the pipeline. Evidence, claims, contradictions, and research gaps are always
reproducible, and claims link back through evidence to specific sources.

Each pipeline stage is **resumable**: artifacts are saved to `data/projects/<name>/memory/`
and skipped on re-run unless `--force` is passed. Fact-Check, Self-Check, hypothesis
verification, and the research fallbacks are **deterministic engines** (rules, not LLM) —
they verify structure and consistency of the output without calling an API.

### Research Intelligence (v0.4)

On top of the research bundle, SCAD evaluates the _quality of its own research_ with a fully
deterministic, explainable scoring layer — no LLM is involved in any score. The
`ResearchIntelligenceEngine` produces a single `intelligence.json` report:

```mermaid
flowchart LR
    RB[Research Bundle] --> EQ[Evidence Quality]
    RB --> SI[Source Independence]
    RB --> CA[Claim Confidence 2.0]
    RB --> CN[Contradiction Analysis 2.0]
    RB --> CM[Completeness]
    V[Verifications] --> HV[Hypothesis Verification 2.0]
    EQ --> AR[Intelligence Report]
    SI --> AR
    CA --> AR
    CN --> AR
    CM --> U[Uncertainty]
    HV --> U
    U --> AR
    AR --> SC[Stopping Criteria / continue?]

    style EQ fill:#dbeafe,stroke:#3b82f6
    style AR fill:#dcfce7,stroke:#22c55e
    style SC fill:#fef3c7,stroke:#f59e0b
```

- **Evidence Quality** — reliability, strength, directness, specificity, freshness,
  each scored and averaged into an explainable overall.
- **Source Independence** — pairwise structural relationships (identical URL → repost,
  shared publisher → derived, shared domain → reference, distinct outlets → independent,
  otherwise `UNKNOWN`). Independence is never silently assumed: a lone source can never
  count as independent, and a pair with only `UNKNOWN` relationships yields no verdict.
- **Claim Confidence 2.0** — support vs contradiction strength, agreement, independence
  ratio, source reliability and completeness impact, collapsed into one of
  `STRONGLY_SUPPORTED → SUPPORTED → PARTIALLY_SUPPORTED → INCONCLUSIVE → CONTESTED →
CONTRADICTED → INSUFFICIENT_EVIDENCE`.
- **Contradiction Analysis 2.0** — each conflict is resolved into a likely context
  (time/population/definition/scope/methodology/measurement) before it can be branded a
  genuine contradiction.
- **Completeness & stopping** — nine weighted dimensions, critical gaps, unresolved
  contradictions, and a deterministic "should we keep researching?" decision that always
  respects hard resource limits. Substantive uncertainty (`CONFLICTING_EVIDENCE`,
  `LOW_QUALITY_EVIDENCE`) also feeds the decision, so research does not "stop green" while
  the report itself flags serious uncertainty.
- **Explicit Uncertainty** — claims and hypotheses carry typed uncertainty
  (`UNCERTAIN`, `INSUFFICIENT_EVIDENCE`, `CONFLICTING_EVIDENCE`, `LOW_QUALITY_EVIDENCE`)
  instead of plain low confidence.
- **Hypothesis Verification 2.0** — the base verdict is enriched with evidence quality,
  independent source counts, the contradiction records that touch the hypothesis's
  evidence, alternative explanations and hypothesis-level uncertainty.

> **Caveat.** Every score above is a _weighted heuristic for review_, not an objective
> measure of truth. SCAD never asserts that a source is truly independent or that research
> is complete — it reports what the structural signals suggest and always keeps `UNKNOWN`
> as a legal answer.

## Quick Start

```bash
npm install
npm run build
npm run lint
npm test
```

Run the local viewer after building (repeat `npm run build` after changing source files):

```bash
npm run dev
```

`npm start` also starts the already-built viewer. Press Ctrl+C to stop it before rebuilding.
The build stages and verifies the viewer assets before replacing `dist/`. If startup reports
an incomplete build, run `npm run build` again. For interrupted builds and lock recovery,
see [the build lifecycle](docs/v0.15-build-lifecycle.md).

Generate a documentary concept offline (no API key required):

```bash
LLM_PROVIDER=mock npx scad documentary humanity-species --interactive
```

The mock provider returns deterministic JSON responses and the built-in mock search provider
works offline. The interactive flag lets a person review each checkpoint before the next
stage uses it.

## Commands

| Command                                                 | Description                                                          |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| `npx scad documentary <title>`                          | Generate a candidate until a human review is required                |
| `npx scad documentary <title> --force`                  | Re-run all stages from scratch                                       |
| `npx scad documentary <title> --interactive`            | Halt at checkpoints for human approval                               |
| `npx scad documentary <title> --provider <mock\|brave>` | Override the search provider for this run                            |
| `npx scad sources <project>`                            | Inspect research sources                                             |
| `npx scad evidence <project>`                           | Inspect extracted evidence                                           |
| `npx scad contradictions <project>`                     | Inspect detected contradictions                                      |
| `npx scad gaps <project>`                               | Inspect research gaps and priorities                                 |
| `npx scad trace <project>`                              | Show shot → claim → evidence → source tracing                        |
| `npx scad intelligence <project>`                       | Show the v0.4 intelligence report summary                            |
| `npx scad intelligence <project> <view>`                | One view: quality\|completeness\|verify\|contradictions\|uncertainty |
| `npx scad help`                                         | Show help text                                                       |

### Human Approval

SCAD requires human review before a pipeline checkpoint can authorize downstream work. Pass
`--interactive` (or `-i`) to review each checkpoint:

- **RESEARCH REVIEW** → **HYPOTHESIS REVIEW** → **NARRATIVE REVIEW** → **FINAL FACT CHECK**

At every checkpoint you can: `(a)pprove`, `(r)eject`, `(m)odify` (opens the artifact in
`$EDITOR`), or `(g)enerate` the stage again. Approved states are recorded in
`data/projects/<name>/memory/approved.json`. Machine decisions cannot approve checkpoints.
Without the flag, generation stops at the first checkpoint that needs human review and keeps
the candidate for a later interactive run.

Set `SCAD_DATA_DIR` to change the output root (default: `data/projects`).

## Configuration

Configure via `.env` (see `.env.example`):

| Setting                         | Values                                                      | Notes                                                                 |
| ------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| `LLM_PROVIDER`                  | `opencode` \| `ollama` \| `mock` \| `openai` \| `anthropic` | LLM backend; `mock` is fully offline                                  |
| `OPENAI_API_KEY`                |                                                             | Required for `LLM_PROVIDER=openai`                                    |
| `OPENAI_MODEL`                  | e.g. `gpt-4o`                                               | OpenAI model (used unless overridden)                                 |
| `SCAD_LLM_OUTPUT_TOKEN_BUDGETS` | JSON object keyed by stage, e.g. `{"narrative":8192}`       | Optional per-stage output token caps for OpenAI, Anthropic and Ollama |
| `ANTHROPIC_API_KEY`             |                                                             | Required for `LLM_PROVIDER=anthropic`                                 |
| `ANTHROPIC_MODEL`               | e.g. `claude-sonnet-4-20250514`                             | Anthropic model (used unless overridden)                              |
| `SEARCH_PROVIDER`               | `mock` (default) \| `brave`                                 | Search backend for the research engine                                |
| `BRAVE_SEARCH_API_KEY`          |                                                             | Required for `SEARCH_PROVIDER=brave`                                  |
| `CONTENT_PROVIDER`              | `noop` (default) \| `mock` \| `http`                        | Full-page content fetcher for evidence                                |
| `RESEARCH_MAX_QUERIES`          | `10`                                                        | Max sub-questions per research run                                    |
| `RESEARCH_MAX_RESULTS`          | `8`                                                         | Max search results per query                                          |
| `RESEARCH_MAX_FOLLOWUP_ROUNDS`  | `1`                                                         | How often gaps trigger follow-up research                             |
| `RESEARCH_MAX_SOURCES`          | `40`                                                        | Global cap on collected sources                                       |
| `RESEARCH_MAX_CONTENT`          | `8000`                                                      | Per-source content length limit (chars)                               |
| `SCAD_REFERENCE_DATE`           | ISO date, e.g. `2026-01-15`                                 | Roots freshness + `generatedAt` for reproducible scores               |
| `CACHE_ENABLED`                 | `1`                                                         | `0` disables the JSON file cache entirely                             |
| `CACHE_TTL`                     | `86400`                                                     | Cache TTL in seconds                                                  |
| `SCAD_CACHE_DIR`                | `data/cache`                                                | Where cache JSON files are stored (`data/` is gitignored)             |
| `SCAD_DATA_DIR`                 | `data/projects`                                             | Where documentary projects are stored                                 |

OpenAI and Anthropic providers use native JSON Schema constrained output when the
selected model supports it. If the API rejects that format, they fall back to JSON
mode with an explicit JSON instruction; the output is still validated against the
stage's Zod schema before the pipeline accepts it. Other providers continue using
their existing JSON response behavior.

Set `SCAD_LLM_OUTPUT_TOKEN_BUDGETS` to a JSON object mapping structured-output stage
names to positive token limits, for example `{"research-plan":2048,"narrative":8192}`.
OpenCode uses its model configuration for output limits and does not consume this setting.
Browser run records show provider-reported input/output token totals by stage, the peak
output tokens per call against its limit, and calls reported as truncated. Providers may
omit usage, so the UI marks missing measurements instead of treating them as zero.

The local viewer bundles the variable Roboto font and its SIL Open Font License, including
Latin and Cyrillic subsets. Main text uses 16px type with a 1.6 line height and does not
depend on a remote font service.

### Providers & caching

- **LLM** — `openai` and `anthropic` call the real APIs with retry/timeout handling;
  `opencode` and `ollama` run local or remote models; `mock` returns deterministic JSON.
- **Search** — `brave` calls Brave Search (1000 free requests/month); `mock` is an offline
  fixture provider used by tests and demos.
- **Content** — real research is enriched with full page text: `http` fetches and extracts
  the page body (size-capped), `mock` serves fixture text, `noop` relies on snippets.
- **Cache** — search and content results are persisted as JSON under `SCAD_CACHE_DIR`
  keyed by provider + canonical URL, honoring `CACHE_ENABLED`/`CACHE_TTL`.

All real providers share `fetchWithRetry` (`src/providers/http.ts`): per-attempt timeouts,
exponential backoff, `Retry-After` handling, and automatic retry on transient failures
(408/429/5xx, timeouts, network errors).

## Project Structure

```
src/
  core/          # Domain types, Zod schemas, pipeline engine, memory store
  agents/        # LLM agents + deterministic engines (research, hypothesis, ...)
  providers/     # LLM + search + content + cache provider abstractions
  storage/       # Artifact export (project-store)
  cli/           # CLI entry point (bin.ts → cli.ts → dispatch.ts)
prompts/         # System prompt files per stage (loaded at runtime)
tests/           # Vitest unit + integration + E2E tests (offline)
examples/        # Generated documentary concept projects (mock provider)
```

Providers are injected into the research engine through small single-responsibility
interfaces: `SearchProvider`, `ContentProvider`, and `LLMProvider`. Cached variants wrap
any implementation without changing its contract, so the offline path and the real-API
path share one codebase.

### Agent Types

| Component                    | Stage        | Type          | Description                                                        |
| ---------------------------- | ------------ | ------------- | ------------------------------------------------------------------ |
| `ResearchEngine`             | `research`   | LLM + rules   | Plan → search → evidence → claims → contradictions → gaps loop     |
| `ClaimsAgent`                | `claims`     | LLM           | Legacy claim extraction (used only when research has no claims)    |
| `HypothesisAgent`            | `hypotheses` | LLM           | Generates testable hypotheses grounded in evidence                 |
| `verifyHypotheses`           | `hypotheses` | Deterministic | Verifies hypotheses against evidence, gaps, and contradictions     |
| `ResearchIntelligenceEngine` | `research`   | Deterministic | v0.4: quality/independence/confidence/completeness/uncertainty     |
| `FactCheckEngine`            | `factCheck`  | Deterministic | Verifies claims against research sources                           |
| `NarrativeAgent`             | `narrative`  | LLM           | Writes a narrative structure with knowledge-level tagged sentences |
| `VisualAgent`                | `visual`     | LLM           | Converts narrative into visual shots                               |
| `SelfCheckEngine`            | `selfCheck`  | Deterministic | Validates structural consistency of all outputs                    |

## Testing

```bash
npm test          # unit + integration + E2E tests (offline, deterministic)
npm run check     # TypeCheck (tsc --noEmit)
npm run lint      # ESLint (zero warnings)
npm run format:check # Prettier
```

All tests run **offline** with `MockLLMProvider` / `MockSearchProvider` — no API key
required. Real-provider behavior (Brave, OpenAI, Anthropic, HTTP content) is exercised
against mocked `fetch` calls.

## Traceability

Every shot in the output traces back through the evidence chain:

```
SHOT → SNT (narrative sentence) → CLM (claim) → EVID (evidence) → SRC (source)
```

`TraceService` builds the full report from the research bundle, and
`buildTraceabilityReport()` covers the legacy pipeline; both are included in the output
(`traceability.json`). When an intelligence report exists, each trace entry is enriched
with the claim's v0.4 assessment, evidence quality, contradiction analyses and explicit
uncertainties.

## Domain Model

Core entities produced and consumed by the pipeline (all validated with Zod):

| Entity                       | Stage          | Description                                                     |
| ---------------------------- | -------------- | --------------------------------------------------------------- |
| `Source`                     | `research`     | A normalized, deduplicated reference with reliability/relevance |
| `SearchQuery`                | `research`     | A concrete query bound to a sub-question                        |
| `Evidence`                   | `research`     | A claim-level finding tied to exactly one source                |
| `Claim`                      | `research`     | A conclusion backed by linked evidence ids and sources          |
| `Contradiction`              | `research`     | Classified conflicts (population/period/definition/methodology) |
| `ResearchGap`                | `research`     | Uncovered sub-questions, weak evidence or open verification     |
| `ResearchBundle`             | `research`     | The full deterministic research output of one run               |
| `EvidenceQuality`            | `intelligence` | Five-dimension quality portrait of every evidence item          |
| `SourceIndependenceResult`   | `intelligence` | Pairwise source relationships and independence profile          |
| `ClaimConfidenceAssessment`  | `intelligence` | Claim Confidence 2.0 with reasons                               |
| `ContradictionAnalysis`      | `intelligence` | Conflict resolved into a likely context                         |
| `ResearchCompleteness`       | `intelligence` | Nine weighted dimensions + stopping criteria                    |
| `Uncertainty`                | `intelligence` | Typed uncertainty per claim/hypothesis/research                 |
| `VerificationResult`         | `intelligence` | Hypothesis Verification 2.0 enrichment                          |
| `ResearchIntelligenceReport` | `intelligence` | The full v0.4 report (`intelligence.json`)                      |
| `Hypothesis`                 | `hypotheses`   | A testable assumption grounded in evidence                      |
| `FactCheckAssessment`        | `factCheck`    | A claim checked against the research artifact                   |
| `Narrative`                  | `narrative`    | Sections of knowledge-tagged sentences                          |
| `Shot`                       | `visual`       | A timed visual beat linked to narrative sentences               |
| `SelfCheck`                  | `selfCheck`    | Structural validation report over all artifacts                 |
| `TraceabilityReport`         | `traceability` | Shot → sentence → claim → evidence → source chain               |

**Research loop.** The research stage runs `question → plan → search → sources → evidence →
claims → contradictions → gaps → follow-up research → updated claims`, then ships the
`ResearchBundle` to hypotheses and fact-check. Because the whole chain degrades to
deterministic fallbacks, the loop runs identically offline and online.

## Roadmap and delivery status

The initial v0.1–v0.4.1 research pipeline milestones are complete. Subsequent delivered
increments extend the same system:

- **v0.5 — Reasoning and hypothesis evolution (done).** A deterministic decision cycle,
  immutable hypothesis history, stopping rules and scoped writes.
- **v0.6–v0.7 — Reasoning-to-production handoff (done).** Signed context and provenance,
  one-way write boundaries, guarded narrative/visual output, independent SelfCheck audit,
  and staleness reporting.
- **v0.8–v0.10 — Governed production changes (done).** Reviewed production revisions,
  explicit narrative references and coverage, and durable SelfCheck issue decisions.
- **v0.11–v0.13 — Local workspace and browser runs (done).** Project management, guarded
  writes, human checkpoints, run history, research review and local exports.
- **v0.14–v0.14.3 — Publication packages (implemented).** Version-bound local packages,
  draft protection, crash recovery and read-only comparison. The rendered Chrome pre-flight
  for the v0.14.3 comparison passed at desktop and narrow widths. See
  `docs/workspace-preflight.md` for the evidence and remaining device checks.

Recent LLM improvements add native structured output where supported, consistent stop and
refusal handling, configurable per-stage output limits, and provider-reported token usage in
browser run history. These changes are delivered after the v0.14.3 package increment.

v0.15 implements the build and viewer startup lifecycle described in
[the design note](docs/v0.15-build-lifecycle.md). Vector storage, additional search providers
and richer approval controls remain unscheduled. Choose the next increment after reviewing
user priorities.

## License

MIT

## v0.8 — Governed production revisions

Production staleness remains diagnostic. Revisions require a reviewed plan ID
and explicit human checkpoints, including a final review of the whole bundle.

```bash
scad production humanity-species plan
scad production humanity-species plan narrative
scad production humanity-species revise PLAN_<full-signature> narrative
scad production humanity-species history
scad production humanity-species diff REV_0001
scad production humanity-species resume
scad production humanity-species reject
```

Use the exact command printed by `plan`. An explicit requested stage is included
in the plan identity. Upstream staleness expands the plan: a narrative revision
regenerates visual and SelfCheck; a changed reasoning context regenerates the
entire production suffix. Planning does not call an LLM or write any files.
The existing reference date and intelligence limits are retained.

`memory/production-revisions.json` is a signed, schema-validated journal using
the existing atomic JSON store. It contains the previous production snapshot,
the plan, a candidate, saved stage checkpoints, and completed revision history.
No epistemic or reasoning stage is run. The revision engine can write only its
journal and production keys; human approvals use the existing governance ledger,
with revision-specific stage identities and content/dependency signatures.

Current production files stay unchanged while the candidate is generated and
reviewed. All affected stages require human approval. Narrative/visual edits are
schema-validated and guarded again before the exact resulting content is signed.
Context and audit cannot be manually replaced. The final checkpoint shows the
script, audit (including FAIL/UNKNOWN), and structural diff. Human acceptance does
not change an audit verdict or supply evidence.

After final approval the journal enters `PUBLISHING`; canonical production keys
are replaced one at a time, then the revision becomes `COMPLETED`. This is a
recoverable publication protocol, **not a multi-file atomic transaction**.
Production inspection refuses to report a partially published bundle, and legacy
documentary/stage/reason CLI writers refuse a pending revision. Resume accepts
only baseline/candidate values during publication, checks the final approval,
and retries writes idempotently. Before publication, resume checks the frozen
epistemic/reasoning bytes and current production; external drift stops the run.
Saved candidates are re-reviewed after a crash without regenerating that stage.
If exports fail after completion, `production resume` retries the last completed
snapshot without generation or new approvals.

Reject preserves both the previous production and rejected candidate. A rejected
draft may be replanned. A publishing revision must be resumed, not rejected.
Completed revisions retain their original snapshots and decisions; subsequent
revisions do not overwrite their history. Corrupt journals fail closed.

Limits: use one writer per project; direct filesystem edits and concurrent library
writers are unsupported. A drift during publication requires restoring the
frozen inputs and resuming. Plans require an existing parseable ReasoningContext
and research; this feature does not bootstrap a new project or recover arbitrary
schema corruption. Structural diff makes no claim of semantic equivalence.
The audit cannot certify future canonical writes; that scope check may remain
UNKNOWN. No automatic feedback, research, reasoning, or media generation is added.

## v0.9 — Explicit narrative references and structural coverage

Narrative sentences optionally carry `hypothesisIds`, `uncertaintyIds`,
`contradictionIds`, and `constraintTreatments` (constraint ID, exact subject IDs,
treatment kind, explanation). Existing sentences remain valid without these fields;
absent fields are not synthesized during parsing or replay.

Hypothesis IDs identify an assertion even when its prose is paraphrased. The guard
uses explicit unverified hypothesis links to enforce the knowledge ceiling, while
retaining lexical detection for omitted references. A hypothesis link never creates
evidence or authorizes an unsupported FACT. Merely citing an established supporting
claim does not assert the hypothesis. Guards preserve IDs and text; the independent
audit reports dangling and unrelated links instead of deleting them.

`selfCheck.production.narrativeReferences` separates `structuralStatus` from
`semanticStatus`. It resolves targets against the signed ReasoningContext, checks
uncertainty subject relationships, contradiction sides, treatment kinds/subjects,
and unique sentence ownership. Coverage lists the actual responsible sentence IDs.
Missing treatments are reported; human approval constraints are marked GOVERNANCE
and cannot be fulfilled by model-authored text. A contradiction treatment requires
both sides across its referenced sentences for structural coverage.

Valid IDs or a convincing treatment explanation **do not prove the prose obeys the
constraint**. Semantic status stays UNKNOWN. Explicit-reference narratives cannot
receive a clean epistemic PASS based only on these declarations; broken references
cause TRACEABILITY FAIL. Existing label, evidence-chain, uncertainty, contradiction,
visual and scope checks remain active. Legacy narratives receive a legacy/UNKNOWN
reference report without changing the established v0.7 checking policy.

The script, CLI audit and human review show the references and report. Reference
metadata participates in artifact content signatures and dependency-bound approvals:
a metadata edit can stale visual/SelfCheck and requires review in a production
revision. v0.8 snapshots retain the fields and reference reports through crash/resume.
No new memory store, LLM judge, embeddings, research feedback, belief updates or
autonomous regeneration are introduced.

## v0.10 — governed SelfCheck issues

Production diagnostics can be captured in a signed `production-issues` journal.
Synchronization is explicit and requires CURRENT dependencies and a stored audit
that matches independent content checks. Historical scope observations cannot be
reconstructed from snapshots: read-time scope stays UNKNOWN, and historical scope
violations are retained. Only `selfCheck.production` diagnostics are tracked here;
legacy SelfCheck lists and semantic UNKNOWNs do not become invented findings.

```text
scad production <project> issues list
scad production <project> issues sync
scad production <project> issues show ISS_<hash>
scad production <project> issues decide ISS_<hash> fix "Repair the broken reference"
scad production <project> issues decide ISS_<hash> research "Check the source"
scad production <project> issues decide ISS_<hash> reasoning "Reconsider the hypothesis"
scad production <project> issues decide ISS_<hash> defer "Await specialist review"
scad production <project> issues decide ISS_<hash> dismiss "Accepted diagnostic limitation"
scad production <project> issues resume ISS_<hash>
scad production <project> issues verify ISS_<hash>
```

List/show are read-only and retain history, subject IDs, affected sentence/shot IDs,
and upstream references. Show reports snapshot freshness. Decisions need a rationale
and explicit human approval; automatic or edited approval cannot authorize them.
Authorization is saved before execution. Resume continues that exact operation;
an already committed request is not appended twice, even if production has since
changed. A rejected revision can be resumed to record cancellation of the issue
operation and reopen the issue, without claiming success.

Fix reuses governed v0.8 narrative/visual/SelfCheck revisions and exports the
completed snapshot. It starts at narrative in this increment. Research/reasoning
requests require a sealed, stopped reasoning cycle and append only to the existing
`decisions` ledger. Invoke `scad reason <project>` explicitly to start reasoning.
Its cycle header acknowledges issue governance requests once; acknowledgement
survives a crash before the cursor write. The diagnostic and requested action remain
audit metadata and never force policy selection, answer a paused input checkpoint,
create evidence or increase confidence. A handoff does not promise that requested
research will be performed.

Fix/handoff leaves AWAITING_VERIFICATION. Explicit verification closes an issue
only on a different CURRENT snapshot, with no matching kind/subject finding and
PASS for its relevant independent check. UNKNOWN cannot close it. Dismiss/defer
are dispositions, not proof of resolution. Historical resolved snapshots remain
historical; later findings get new IDs. No automatic synchronization, regeneration,
feedback loop, second decision ledger, UI or media generation is introduced.

Journals assume one writer per project. Each file write is atomic; a revision is
not a multi-file transaction. Signatures detect drift rather than malicious forgery.
The increment also preserves validated raw revision snapshots/journals, preventing
schema reconstruction from changing field order covered by existing dependency
signatures. Generated replacement artifacts are still validated and guarded.
