import { describe, expect, it } from "vitest"
import {
  DEFAULT_GOVERNANCE_POLICY,
  GOVERNANCE_ACTIONS,
  evaluateGovernancePolicy,
  evaluateLedgerGovernanceApproval,
  evaluateStageGovernanceApproval,
  type GovernanceAction,
  type GovernanceActor,
  type GovernanceApproval,
  type GovernanceContext,
  type GovernanceProposal,
  type GovernancePolicy,
} from "../src/core/governance/policy.js"

const artifactSignature = "a".repeat(64)
const dependencySignature = "b".repeat(64)
const proposal = { artifactSignature, dependencySignature }
const human = { kind: "human", source: "local-operator" } as const
const system = { kind: "system", source: "scad" } as const

function approval(
  action: GovernanceAction = "reasoning_to_production_handoff",
  authority: GovernanceApproval["authority"] = "human",
): GovernanceApproval {
  return { action, authority, ...proposal }
}

function requiredApprovalContext(
  overrides: {
    actor?: GovernanceActor
    proposal?: GovernanceProposal
    approval?: GovernanceApproval
  } = {},
): GovernanceContext {
  return {
    action: "reasoning_to_production_handoff",
    actor: system,
    proposal,
    ...overrides,
  }
}

describe("governance policy mapping", () => {
  it("defines an explicit class for every registered action", () => {
    expect(Object.keys(DEFAULT_GOVERNANCE_POLICY.actionClasses).sort()).toEqual(
      [...GOVERNANCE_ACTIONS].sort(),
    )
    expect(DEFAULT_GOVERNANCE_POLICY.actionClasses).toEqual({
      research: "AUTONOMOUS",
      evidence_extraction: "AUTONOMOUS",
      intelligence_calculation: "AUTONOMOUS",
      reasoning_analysis: "AUTONOMOUS",
      draft_narrative_generation: "AUTONOMOUS",
      research_checkpoint_approval: "REVIEW_REQUIRED",
      production_artifact_review: "REVIEW_REQUIRED",
      reasoning_to_production_handoff: "HUMAN_APPROVAL_REQUIRED",
      publication_release_export: "HUMAN_APPROVAL_REQUIRED",
      governance_policy_modification: "HUMAN_ONLY",
      approval_revocation: "HUMAN_ONLY",
    })
  })

  it.each([
    "research",
    "evidence_extraction",
    "intelligence_calculation",
    "reasoning_analysis",
    "draft_narrative_generation",
  ] as const)("allows autonomous action %s for a system actor", (action) => {
    expect(evaluateGovernancePolicy({ action, actor: system })).toMatchObject({
      outcome: "ALLOW",
      actionClass: "AUTONOMOUS",
      reasonCode: "AUTONOMOUS_ACTION_ALLOWED",
    })
  })

  it.each(["research_checkpoint_approval", "production_artifact_review"] as const)(
    "requires review for %s",
    (action) => {
      const context = { action, actor: system, proposal } as const
      expect(evaluateGovernancePolicy(context)).toMatchObject({
        outcome: "REQUIRE_APPROVAL",
        actionClass: "REVIEW_REQUIRED",
        reasonCode: "REVIEW_REQUIRED",
      })
      expect(
        evaluateGovernancePolicy({ ...context, actor: human, approval: approval(action) }),
      ).toMatchObject({
        outcome: "ALLOW",
        reasonCode: "HUMAN_APPROVAL_MATCHED",
      })
    },
  )

  it.each(["reasoning_to_production_handoff", "publication_release_export"] as const)(
    "requires an exact human approval for %s",
    (action) => {
      const context = { action, actor: system, proposal } as const
      expect(evaluateGovernancePolicy(context)).toMatchObject({
        outcome: "REQUIRE_APPROVAL",
        actionClass: "HUMAN_APPROVAL_REQUIRED",
        reasonCode: "HUMAN_APPROVAL_MISSING",
      })
      expect(evaluateGovernancePolicy({ ...context, approval: approval(action) })).toMatchObject({
        outcome: "ALLOW",
        reasonCode: "HUMAN_APPROVAL_MATCHED",
      })
    },
  )

  it.each(["governance_policy_modification", "approval_revocation"] as const)(
    "permits %s only for a human actor",
    (action) => {
      expect(evaluateGovernancePolicy({ action, actor: human })).toMatchObject({
        outcome: "ALLOW",
        actionClass: "HUMAN_ONLY",
        reasonCode: "HUMAN_ONLY_ACTION_ALLOWED",
      })
      expect(evaluateGovernancePolicy({ action, actor: system })).toMatchObject({
        outcome: "DENY",
        reasonCode: "HUMAN_ACTOR_REQUIRED",
      })
    },
  )
})

describe("approval binding and fail-closed outcomes", () => {
  it("does not accept a human-labeled approval from a system actor", () => {
    expect(
      evaluateGovernancePolicy({
        action: "research_checkpoint_approval",
        actor: system,
        proposal,
        approval: approval("research_checkpoint_approval"),
      }),
    ).toMatchObject({ outcome: "DENY", reasonCode: "HUMAN_ACTOR_REQUIRED" })
  })

  it("does not interpret an automated decision as human approval", () => {
    expect(
      evaluateGovernancePolicy(
        requiredApprovalContext({ approval: approval("reasoning_to_production_handoff", "auto") }),
      ),
    ).toMatchObject({ outcome: "DENY", reasonCode: "AUTOMATED_APPROVAL_NOT_AUTHORIZED" })
  })

  it("rejects an approval recorded for another action", () => {
    expect(
      evaluateGovernancePolicy(
        requiredApprovalContext({ approval: approval("publication_release_export") }),
      ),
    ).toMatchObject({ outcome: "DENY", reasonCode: "APPROVAL_ACTION_MISMATCH" })
  })

  it("requires a new review after the artifact signature changes", () => {
    expect(
      evaluateGovernancePolicy(
        requiredApprovalContext({
          approval: approval(),
          proposal: { ...proposal, artifactSignature: "c".repeat(64) },
        }),
      ),
    ).toMatchObject({ outcome: "REQUIRE_APPROVAL", reasonCode: "ARTIFACT_SIGNATURE_MISMATCH" })
  })

  it("requires a new review after a dependency signature changes", () => {
    expect(
      evaluateGovernancePolicy(
        requiredApprovalContext({
          approval: approval(),
          proposal: { ...proposal, dependencySignature: "c".repeat(64) },
        }),
      ),
    ).toMatchObject({ outcome: "REQUIRE_APPROVAL", reasonCode: "DEPENDENCY_SIGNATURE_MISMATCH" })
  })

  it("fails closed for unknown actions", () => {
    const context = { action: "unregistered_action", actor: human } as unknown as GovernanceContext
    expect(evaluateGovernancePolicy(context)).toMatchObject({
      outcome: "DENY",
      actionClass: null,
      reasonCode: "UNKNOWN_ACTION",
    })
  })

  it("rejects malformed actors, proposals and approvals", () => {
    const invalidActor = {
      action: "research",
      actor: { kind: "human", source: " " },
    } as unknown as GovernanceContext
    expect(evaluateGovernancePolicy(invalidActor)).toMatchObject({
      outcome: "DENY",
      reasonCode: "INVALID_CONTEXT",
    })

    const invalidProposal = {
      action: "reasoning_to_production_handoff",
      actor: human,
      proposal: { ...proposal, artifactSignature: "bad" },
    } as unknown as GovernanceContext
    expect(evaluateGovernancePolicy(invalidProposal)).toMatchObject({
      outcome: "DENY",
      reasonCode: "INVALID_CONTEXT",
    })

    expect(
      evaluateGovernancePolicy(
        requiredApprovalContext({ approval: { ...approval(), dependencySignature: "bad" } }),
      ),
    ).toMatchObject({ outcome: "DENY", reasonCode: "INVALID_CONTEXT" })
  })

  it("rejects an incomplete policy instead of guessing a class", () => {
    const invalidPolicy = {
      version: "2",
      actionClasses: { research: "AUTONOMOUS" },
    } as unknown as GovernancePolicy
    expect(
      evaluateGovernancePolicy({ action: "research", actor: system }, invalidPolicy),
    ).toMatchObject({
      outcome: "DENY",
      reasonCode: "INVALID_POLICY",
    })
  })
})

describe("existing checkpoint enforcement mapping", () => {
  it.each([
    "research",
    "claims",
    "hypotheses",
    "factCheck",
    "epistemicPreparation",
    "narrative",
    "visual",
    "selfCheck",
    "revision.narrative",
    "revision.final",
    "revision.reasoningContext",
    "reasoningContext",
  ])("allows a matching human decision for %s", (stage) => {
    expect(evaluateStageGovernanceApproval(stage, proposal, "human")).toMatchObject({
      outcome: "ALLOW",
      reasonCode: "HUMAN_APPROVAL_MATCHED",
    })
  })

  it("rejects unknown stages and automated gate decisions", () => {
    expect(evaluateStageGovernanceApproval("future-stage", proposal, "human")).toMatchObject({
      outcome: "DENY",
      reasonCode: "UNKNOWN_ACTION",
    })
    expect(evaluateStageGovernanceApproval("reasoningContext", proposal, "auto")).toMatchObject({
      outcome: "DENY",
      reasonCode: "AUTOMATED_APPROVAL_NOT_AUTHORIZED",
    })
  })

  it("accepts only a current human ApprovalLedger record", () => {
    const current = {
      stage: "research",
      ...proposal,
      authority: "human" as const,
      decidedAt: "2026-12-01T00:00:00.000Z",
      modified: false,
    }
    expect(evaluateLedgerGovernanceApproval("research", current, current).outcome).toBe("ALLOW")
    expect(
      evaluateLedgerGovernanceApproval("research", current, { ...current, authority: "auto" })
        .outcome,
    ).toBe("DENY")
    expect(
      evaluateLedgerGovernanceApproval("research", current, {
        ...current,
        artifactSignature: "c".repeat(64),
      }).reasonCode,
    ).toBe("ARTIFACT_SIGNATURE_MISMATCH")
    expect(
      evaluateLedgerGovernanceApproval("research", current, { ...current, stage: "claims" })
        .outcome,
    ).toBe("DENY")
  })
})
