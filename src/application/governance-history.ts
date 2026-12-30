import { contentSignature, type StageApprovalRecord } from "../core/production/approval.js"
import { governanceActionForCheckpoint, type GovernanceAction } from "../core/governance/policy.js"
import { readPublication, type PublicationState } from "./publication-packages.js"
import type { ProjectRuns, ReviewDecisionReceiptHistory } from "./project-runs.js"
import { JsonMemoryStore } from "../core/memory/json-memory.js"
import { ApprovalLedger } from "../core/production/approval.js"
import { ProjectReader, ViewerError } from "./project-reader.js"
import { lstat, realpath } from "node:fs/promises"
import { join, resolve } from "node:path"
import { z } from "zod"

export type GovernanceHistoryStatus =
  | "APPLIED"
  | "PENDING_RECONCILIATION"
  | "SUPERSEDED"
  | "CURRENT_LEDGER_RECORD"
  | "CURRENT_PACKAGE_VERSION"
  | "STALE_PACKAGE_VERSION"
  | "UNVERIFIED_PACKAGE_VERSION"
  | "HISTORICAL_PACKAGE_VERSION"

export type GovernanceHistoryEvent = {
  id: string
  eventName:
    | "CHECKPOINT_APPROVED"
    | "CHECKPOINT_REJECTED"
    | "STAGE_APPROVED"
    | "AUTOMATED_DISPOSITION"
    | "UNKNOWN_GOVERNANCE_EVENT"
    | "PUBLICATION_APPROVED"
    | "PUBLICATION_REJECTED"
  action: GovernanceAction | "unknown"
  target: string
  decision: "APPROVE" | "REJECT" | "AUTOMATED"
  authority: "human" | "auto"
  actorSource: string
  occurredAt: string
  artifactSignature: string | null
  dependencySignature: string | null
  requestId: string | null
  reason: string | null
  modified: boolean
  policyVersion: string | null
  reasonCode: string | null
  status: GovernanceHistoryStatus
  sources: string[]
}

export type GovernanceHistory = {
  events: GovernanceHistoryEvent[]
  coverage: {
    stageApprovals: "LATEST_PER_STAGE"
    checkpointReceipts: "RETAINED_RECEIPTS"
    publicationDecisions: "RETAINED_VERSIONS"
  }
}

type LedgerRecord = StageApprovalRecord & { decisionId?: string }
const LedgerSchema = z.record(
  z.string(),
  z
    .object({
      stage: z.string().min(1),
      artifactSignature: z.string().regex(/^[a-f0-9]{64}$/),
      dependencySignature: z.string().regex(/^[a-f0-9]{64}$/),
      decidedAt: z.string(),
      authority: z.enum(["human", "auto"]),
      modified: z.boolean(),
      decisionId: z.string().uuid().optional(),
    })
    .passthrough(),
)

function sameApproval(
  record: LedgerRecord,
  approval: {
    stage: string
    artifactSignature: string
    dependencySignature: string
    decidedAt: string
    decisionId?: string
  },
) {
  return (
    record.stage === approval.stage &&
    record.artifactSignature === approval.artifactSignature &&
    record.dependencySignature === approval.dependencySignature &&
    record.decidedAt === approval.decidedAt &&
    record.decisionId === approval.decisionId
  )
}

/** Normalize existing ledgers, receipts and publication versions without persisting a second history. */
export function projectGovernanceHistory(input: {
  approvals: Record<string, LedgerRecord>
  checkpointReceipts: ReviewDecisionReceiptHistory[]
  publication: PublicationState
}): GovernanceHistory {
  const events: GovernanceHistoryEvent[] = []
  const representedLedgerEntries = new Set<string>()

  for (const entry of input.checkpointReceipts) {
    const { request, decision, approval } = entry.receipt
    const stage = approval?.stage ?? entry.stage
    const action = governanceActionForCheckpoint(stage)
    if (approval) {
      const record = input.approvals[approval.stage]
      if (record?.decisionId === request.requestId && sameApproval(record, approval))
        representedLedgerEntries.add(approval.stage)
    }
    const ledgerMatches = approval
      ? input.approvals[approval.stage]?.decisionId === request.requestId &&
        sameApproval(input.approvals[approval.stage]!, approval)
      : true
    events.push({
      id: `checkpoint:${entry.runId}:${request.requestId}`,
      eventName: action
        ? decision.action === "APPROVE"
          ? "CHECKPOINT_APPROVED"
          : "CHECKPOINT_REJECTED"
        : "UNKNOWN_GOVERNANCE_EVENT",
      action: action ?? "unknown",
      target: `checkpoint:${stage}`,
      decision: decision.action,
      authority: "human",
      actorSource: "local-browser-session",
      occurredAt: decision.decidedAt,
      artifactSignature: approval?.artifactSignature ?? request.artifactSignature,
      dependencySignature: approval?.dependencySignature ?? request.dependencySignature,
      requestId: request.requestId,
      reason: decision.reason || null,
      modified: approval?.modified ?? false,
      policyVersion: null,
      reasonCode: null,
      status:
        entry.status === "PENDING_RECONCILIATION"
          ? "PENDING_RECONCILIATION"
          : approval && !ledgerMatches
            ? "SUPERSEDED"
            : "APPLIED",
      sources: [
        ...(entry.status === "APPLIED" ? ["run-receipt", "run-journal"] : ["run-receipt"]),
        ...(ledgerMatches && approval ? ["approval-ledger"] : []),
      ],
    })
  }

  for (const [stage, record] of Object.entries(input.approvals)) {
    const action = governanceActionForCheckpoint(stage)
    if (representedLedgerEntries.has(stage)) continue
    events.push({
      id: `stage-ledger:${stage}:${record.decisionId ?? contentSignature(record)}`,
      eventName: action
        ? record.authority === "human"
          ? "STAGE_APPROVED"
          : "AUTOMATED_DISPOSITION"
        : "UNKNOWN_GOVERNANCE_EVENT",
      action: action ?? "unknown",
      target: `checkpoint:${stage}`,
      decision: record.authority === "human" ? "APPROVE" : "AUTOMATED",
      authority: record.authority,
      actorSource: record.decisionId ? "local-browser-session" : "unattributed-existing-ledger",
      occurredAt: record.decidedAt,
      artifactSignature: record.artifactSignature,
      dependencySignature: record.dependencySignature,
      requestId: record.decisionId ?? null,
      reason: null,
      modified: record.modified,
      policyVersion: null,
      reasonCode: null,
      status: "CURRENT_LEDGER_RECORD",
      sources: ["approval-ledger"],
    })
  }

  const latestByPackage = new Map(input.publication.packages.map((item) => [item.packageId, item]))
  for (const item of input.publication.history) {
    const decision = item.decision
    if (!decision) continue
    const latest = latestByPackage.get(item.packageId)
    const isCurrent = latest?.revision === item.revision
    events.push({
      id: `publication:${item.packageId}:${item.revision}:${decision.decidedAt}`,
      eventName: decision.action === "APPROVE" ? "PUBLICATION_APPROVED" : "PUBLICATION_REJECTED",
      action: "publication_release_export",
      target: `publication:${item.packageId}@${item.revision}`,
      decision: decision.action,
      authority: decision.authority,
      actorSource: "local-publication-review",
      occurredAt: decision.decidedAt,
      artifactSignature: decision.artifactSignature,
      dependencySignature: decision.dependencySignature,
      requestId: null,
      reason: decision.reason || null,
      modified: false,
      policyVersion: null,
      reasonCode: null,
      status: !isCurrent
        ? "HISTORICAL_PACKAGE_VERSION"
        : latest.freshness === "CURRENT"
          ? "CURRENT_PACKAGE_VERSION"
          : latest.freshness === "STALE"
            ? "STALE_PACKAGE_VERSION"
            : "UNVERIFIED_PACKAGE_VERSION",
      sources: ["publication-journal"],
    })
  }

  events.sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || a.id.localeCompare(b.id),
  )
  return {
    events,
    coverage: {
      stageApprovals: "LATEST_PER_STAGE",
      checkpointReceipts: "RETAINED_RECEIPTS",
      publicationDecisions: "RETAINED_VERSIONS",
    },
  }
}

export async function readGovernanceHistory(
  base: string,
  name: string,
  runs: ProjectRuns,
): Promise<GovernanceHistory> {
  await new ProjectReader(base).read(name)
  const root = await realpath(resolve(base))
  const memoryPath = join(root, name, "memory")
  const info = await lstat(memoryPath)
  if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(memoryPath)) !== memoryPath)
    throw new ViewerError(403, "UNSAFE_PATH", "Governance history directory is unsafe")
  let raw: Record<string, StageApprovalRecord>
  try {
    raw = await new ApprovalLedger(new JsonMemoryStore(memoryPath)).all()
  } catch {
    throw new ViewerError(409, "APPROVALS_INVALID", "Approval history needs operator inspection")
  }
  const parsed = LedgerSchema.safeParse(raw)
  if (!parsed.success)
    throw new ViewerError(409, "APPROVALS_INVALID", "Approval history needs operator inspection")
  return projectGovernanceHistory({
    approvals: parsed.data,
    checkpointReceipts: await runs.decisionReceipts(name),
    publication: await readPublication(base, name),
  })
}
