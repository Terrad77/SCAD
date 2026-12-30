import type {
  ApprovalAuthority,
  StageApprovalRecord,
  StageProposal,
} from "../production/approval.js"

export const GOVERNANCE_ACTIONS = [
  "research",
  "evidence_extraction",
  "intelligence_calculation",
  "reasoning_analysis",
  "draft_narrative_generation",
  "research_checkpoint_approval",
  "production_artifact_review",
  "reasoning_to_production_handoff",
  "publication_release_export",
  "governance_policy_modification",
  "approval_revocation",
] as const

export type GovernanceAction = (typeof GOVERNANCE_ACTIONS)[number]

export type GovernanceActionClass =
  "AUTONOMOUS" | "REVIEW_REQUIRED" | "HUMAN_APPROVAL_REQUIRED" | "HUMAN_ONLY"

export type GovernanceOutcome = "ALLOW" | "REQUIRE_APPROVAL" | "DENY"

export type GovernanceReasonCode =
  | "AUTONOMOUS_ACTION_ALLOWED"
  | "REVIEW_REQUIRED"
  | "HUMAN_APPROVAL_MISSING"
  | "HUMAN_APPROVAL_MATCHED"
  | "HUMAN_ONLY_ACTION_ALLOWED"
  | "HUMAN_ACTOR_REQUIRED"
  | "UNKNOWN_ACTION"
  | "INVALID_CONTEXT"
  | "INVALID_POLICY"
  | "AUTOMATED_APPROVAL_NOT_AUTHORIZED"
  | "APPROVAL_ACTION_MISMATCH"
  | "ARTIFACT_SIGNATURE_MISMATCH"
  | "DEPENDENCY_SIGNATURE_MISMATCH"

export type GovernanceActor =
  | { readonly kind: "human"; readonly source: string }
  | { readonly kind: "system"; readonly source: string }

export interface GovernanceProposal {
  readonly artifactSignature: string
  readonly dependencySignature: string
}

/** A read-only approval snapshot supplied by an application boundary. */
export interface GovernanceApproval {
  readonly action: GovernanceAction
  readonly authority: ApprovalAuthority
  readonly artifactSignature: string
  readonly dependencySignature: string
}

export type GovernanceContext =
  | {
      readonly action:
        | "research"
        | "evidence_extraction"
        | "intelligence_calculation"
        | "reasoning_analysis"
        | "draft_narrative_generation"
      readonly actor: GovernanceActor
    }
  | {
      readonly action: "research_checkpoint_approval" | "production_artifact_review"
      readonly actor: GovernanceActor
      readonly proposal: GovernanceProposal
      readonly approval?: GovernanceApproval
    }
  | {
      readonly action: "reasoning_to_production_handoff" | "publication_release_export"
      readonly actor: GovernanceActor
      readonly proposal: GovernanceProposal
      readonly approval?: GovernanceApproval
    }
  | {
      readonly action: "governance_policy_modification" | "approval_revocation"
      readonly actor: GovernanceActor
    }

export interface GovernancePolicy {
  readonly version: string
  readonly actionClasses: Readonly<Record<GovernanceAction, GovernanceActionClass>>
}

interface GovernanceDecisionBase {
  readonly action: string
  readonly actionClass: GovernanceActionClass | null
  readonly policyVersion: string
  readonly reasonCode: GovernanceReasonCode
}

export type GovernanceDecision =
  | (GovernanceDecisionBase & { readonly outcome: "ALLOW" })
  | (GovernanceDecisionBase & { readonly outcome: "REQUIRE_APPROVAL" })
  | (GovernanceDecisionBase & { readonly outcome: "DENY" })

const DEFAULT_ACTION_CLASSES = {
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
} as const satisfies Readonly<Record<GovernanceAction, GovernanceActionClass>>

export const DEFAULT_GOVERNANCE_POLICY: GovernancePolicy = Object.freeze({
  version: "1",
  actionClasses: Object.freeze(DEFAULT_ACTION_CLASSES),
})

const signaturePattern = /^[a-f0-9]{64}$/
const knownActions: ReadonlySet<string> = new Set(GOVERNANCE_ACTIONS)
const actionClasses: ReadonlySet<string> = new Set([
  "AUTONOMOUS",
  "REVIEW_REQUIRED",
  "HUMAN_APPROVAL_REQUIRED",
  "HUMAN_ONLY",
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isSignature(value: unknown): value is string {
  return typeof value === "string" && signaturePattern.test(value)
}

function isActor(value: unknown): value is GovernanceActor {
  if (!isRecord(value) || typeof value.source !== "string" || value.source.trim() === "")
    return false
  return value.kind === "human" || value.kind === "system"
}

export function isHumanGovernanceActor(value: unknown): value is GovernanceActor {
  return isActor(value) && value.kind === "human"
}

function hasProposal(value: unknown): value is GovernanceProposal {
  return (
    isRecord(value) &&
    isSignature(value.artifactSignature) &&
    isSignature(value.dependencySignature)
  )
}

function hasApproval(value: unknown): value is GovernanceApproval {
  return (
    isRecord(value) &&
    typeof value.action === "string" &&
    knownActions.has(value.action) &&
    (value.authority === "human" || value.authority === "auto") &&
    isSignature(value.artifactSignature) &&
    isSignature(value.dependencySignature)
  )
}

function isValidPolicy(policy: GovernancePolicy): boolean {
  if (!isRecord(policy) || typeof policy.version !== "string" || policy.version.trim() === "")
    return false
  if (!isRecord(policy.actionClasses)) return false
  return GOVERNANCE_ACTIONS.every((action) => actionClasses.has(policy.actionClasses[action]))
}

function decision(
  outcome: GovernanceOutcome,
  context: Record<string, unknown>,
  policy: GovernancePolicy,
  actionClass: GovernanceActionClass | null,
  reasonCode: GovernanceReasonCode,
): GovernanceDecision {
  return {
    outcome,
    action: String(context.action ?? ""),
    actionClass,
    policyVersion: policy.version,
    reasonCode,
  }
}

/** Deterministic policy evaluation. Reads only its arguments and performs no I/O. */
export function evaluateGovernancePolicy(
  input: GovernanceContext,
  policy: GovernancePolicy = DEFAULT_GOVERNANCE_POLICY,
): GovernanceDecision {
  const context: Record<string, unknown> = isRecord(input) ? input : {}
  if (!isValidPolicy(policy))
    return decision("DENY", context, DEFAULT_GOVERNANCE_POLICY, null, "INVALID_POLICY")

  const action = context.action
  if (typeof action !== "string" || !knownActions.has(action))
    return decision("DENY", context, policy, null, "UNKNOWN_ACTION")

  const governanceAction = action as GovernanceAction
  const actionClass = policy.actionClasses[governanceAction]
  if (!isActor(context.actor))
    return decision("DENY", context, policy, actionClass, "INVALID_CONTEXT")

  switch (actionClass) {
    case "AUTONOMOUS":
      return decision("ALLOW", context, policy, actionClass, "AUTONOMOUS_ACTION_ALLOWED")
    case "REVIEW_REQUIRED":
      if (!hasProposal(context.proposal))
        return decision("DENY", context, policy, actionClass, "INVALID_CONTEXT")
      if (context.approval === undefined)
        return decision("REQUIRE_APPROVAL", context, policy, actionClass, "REVIEW_REQUIRED")
      if (context.actor.kind !== "human")
        return decision("DENY", context, policy, actionClass, "HUMAN_ACTOR_REQUIRED")
      if (!hasApproval(context.approval))
        return decision("DENY", context, policy, actionClass, "INVALID_CONTEXT")
      if (context.approval.authority !== "human")
        return decision("DENY", context, policy, actionClass, "AUTOMATED_APPROVAL_NOT_AUTHORIZED")
      if (context.approval.action !== action)
        return decision("DENY", context, policy, actionClass, "APPROVAL_ACTION_MISMATCH")
      if (context.approval.artifactSignature !== context.proposal.artifactSignature)
        return decision(
          "REQUIRE_APPROVAL",
          context,
          policy,
          actionClass,
          "ARTIFACT_SIGNATURE_MISMATCH",
        )
      if (context.approval.dependencySignature !== context.proposal.dependencySignature)
        return decision(
          "REQUIRE_APPROVAL",
          context,
          policy,
          actionClass,
          "DEPENDENCY_SIGNATURE_MISMATCH",
        )
      return decision("ALLOW", context, policy, actionClass, "HUMAN_APPROVAL_MATCHED")
    case "HUMAN_APPROVAL_REQUIRED": {
      if (!hasProposal(context.proposal))
        return decision("DENY", context, policy, actionClass, "INVALID_CONTEXT")
      if (context.approval === undefined)
        return decision("REQUIRE_APPROVAL", context, policy, actionClass, "HUMAN_APPROVAL_MISSING")
      if (!hasApproval(context.approval))
        return decision("DENY", context, policy, actionClass, "INVALID_CONTEXT")
      if (context.approval.authority !== "human")
        return decision("DENY", context, policy, actionClass, "AUTOMATED_APPROVAL_NOT_AUTHORIZED")
      if (context.approval.action !== action)
        return decision("DENY", context, policy, actionClass, "APPROVAL_ACTION_MISMATCH")
      if (context.approval.artifactSignature !== context.proposal.artifactSignature)
        return decision(
          "REQUIRE_APPROVAL",
          context,
          policy,
          actionClass,
          "ARTIFACT_SIGNATURE_MISMATCH",
        )
      if (context.approval.dependencySignature !== context.proposal.dependencySignature)
        return decision(
          "REQUIRE_APPROVAL",
          context,
          policy,
          actionClass,
          "DEPENDENCY_SIGNATURE_MISMATCH",
        )
      return decision("ALLOW", context, policy, actionClass, "HUMAN_APPROVAL_MATCHED")
    }
    case "HUMAN_ONLY":
      return context.actor.kind === "human"
        ? decision("ALLOW", context, policy, actionClass, "HUMAN_ONLY_ACTION_ALLOWED")
        : decision("DENY", context, policy, actionClass, "HUMAN_ACTOR_REQUIRED")
    default: {
      const exhaustive: never = actionClass
      return exhaustive
    }
  }
}

/** Resolve the policy action associated with an existing pipeline checkpoint. */
export function governanceActionForCheckpoint(stage: string): GovernanceAction | null {
  if (stage.startsWith("revision.")) {
    const revisionStage = stage.slice("revision.".length)
    if (revisionStage === "reasoningContext") return "reasoning_to_production_handoff"
    if (["narrative", "visual", "selfCheck", "final"].includes(revisionStage))
      return "production_artifact_review"
    return null
  }
  switch (stage) {
    case "research":
    case "claims":
    case "hypotheses":
    case "factCheck":
    case "epistemicPreparation":
      return "research_checkpoint_approval"
    case "reasoningContext":
      return "reasoning_to_production_handoff"
    case "narrative":
    case "visual":
    case "selfCheck":
      return "production_artifact_review"
    default:
      return null
  }
}

/** Evaluate an exact human decision using approval evidence from the current source of truth. */
export function evaluateRecordedGovernanceApproval(
  action: GovernanceAction,
  proposal: GovernanceProposal,
  approval: GovernanceApproval,
): GovernanceDecision {
  const actor: GovernanceActor =
    approval.authority === "human"
      ? { kind: "human", source: "existing-review-flow" }
      : { kind: "system", source: "automated-review-flow" }
  const context = { action, actor, proposal, approval } as GovernanceContext
  return evaluateGovernancePolicy(context)
}

/** Evaluate a decision returned by an existing stage review gate. */
export function evaluateStageGovernanceApproval(
  stage: string,
  proposal: GovernanceProposal,
  authority: ApprovalAuthority,
  trustedActor?: GovernanceActor,
): GovernanceDecision {
  const action = governanceActionForCheckpoint(stage)
  if (!action) {
    return evaluateGovernancePolicy({
      action: stage,
      actor: { kind: "system", source: "stage" },
    } as GovernanceContext)
  }
  const approval = { action, authority, ...proposal }
  if (trustedActor)
    return evaluateGovernancePolicy({
      action,
      actor: trustedActor,
      proposal,
      approval,
    } as GovernanceContext)
  return evaluateGovernancePolicy({
    action,
    actor:
      trustedActor ??
      (authority === "human"
        ? { kind: "human", source: "existing-review-flow" }
        : { kind: "system", source: "automated-review-flow" }),
    proposal,
    approval,
  } as GovernanceContext)
}

/** Evaluate the current record from ApprovalLedger without creating a second approval source. */
export function evaluateLedgerGovernanceApproval(
  stage: string,
  proposal: StageProposal,
  record: StageApprovalRecord,
): GovernanceDecision {
  const action = governanceActionForCheckpoint(stage)
  if (!action) {
    return evaluateGovernancePolicy({
      action: stage,
      actor: { kind: "system", source: "ledger" },
    } as GovernanceContext)
  }
  if (record.stage !== proposal.stage) {
    return evaluateGovernancePolicy({
      action,
      actor: { kind: "system", source: "ledger" },
      proposal,
      approval: { action: "" as GovernanceAction, authority: record.authority, ...proposal },
    } as GovernanceContext)
  }
  return evaluateRecordedGovernanceApproval(action, proposal, {
    action,
    authority: record.authority,
    artifactSignature: record.artifactSignature,
    dependencySignature: record.dependencySignature,
  })
}
