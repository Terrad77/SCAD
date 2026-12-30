import { describe, expect, it } from "vitest"
import {
  projectGovernanceHistory,
  type GovernanceHistoryEvent,
} from "../src/application/governance-history.js"
import type { ReviewDecisionReceiptHistory } from "../src/application/project-runs.js"
import type { PublicationState } from "../src/application/publication-packages.js"

const artifactSignature = "a".repeat(64)
const dependencySignature = "b".repeat(64)
const decidedAt = "2026-10-28T12:00:00.000Z"
const requestId = "00000000-0000-4000-8000-000000000001"
const runId = "00000000-0000-4000-8000-000000000002"

function publication(history: PublicationState["history"] = []): PublicationState {
  return {
    projectVersion: "c".repeat(64),
    journalVersion: "d".repeat(64),
    verified: true,
    sources: [],
    notices: [],
    packages: [],
    history,
  }
}

describe("read-only governance history projection", () => {
  it("merges an applied checkpoint receipt with its existing ledger record", () => {
    const approval = {
      stage: "research",
      artifactSignature,
      dependencySignature,
      decidedAt,
      authority: "human" as const,
      modified: false,
      decisionId: requestId,
    }
    const receipt = {
      runId,
      stage: "research",
      status: "APPLIED" as const,
      receipt: {
        request: {
          requestId,
          runId,
          expectedVersion: "e".repeat(64),
          artifactSignature,
          dependencySignature,
          action: "APPROVE" as const,
          reason: "Reviewed sources",
        },
        decision: { requestId, action: "APPROVE" as const, reason: "Reviewed sources", decidedAt },
        approval,
      },
    } as ReviewDecisionReceiptHistory
    const history = projectGovernanceHistory({
      approvals: { research: approval },
      checkpointReceipts: [receipt],
      publication: publication(),
    })
    expect(history.events).toEqual([
      expect.objectContaining({
        id: `checkpoint:${runId}:${requestId}`,
        eventName: "CHECKPOINT_APPROVED",
        action: "research_checkpoint_approval",
        authority: "human",
        actorSource: "local-browser-session",
        status: "APPLIED",
        sources: ["run-receipt", "run-journal", "approval-ledger"],
      }),
    ])
    expect(history.coverage).toEqual({
      stageApprovals: "LATEST_PER_STAGE",
      checkpointReceipts: "RETAINED_RECEIPTS",
      publicationDecisions: "RETAINED_VERSIONS",
    })
  })

  it("labels pending receipts and does not invent policy metadata", () => {
    const history = projectGovernanceHistory({
      approvals: {},
      checkpointReceipts: [
        {
          runId,
          stage: "research",
          status: "PENDING_RECONCILIATION",
          receipt: {
            request: {
              requestId,
              runId,
              expectedVersion: "e".repeat(64),
              artifactSignature,
              dependencySignature,
              action: "REJECT",
              reason: "Needs stronger sources",
            },
            decision: {
              requestId,
              action: "REJECT",
              reason: "Needs stronger sources",
              decidedAt,
            },
            approval: null,
          },
        } as ReviewDecisionReceiptHistory,
      ],
      publication: publication(),
    })
    expect(history.events[0]).toMatchObject({
      eventName: "CHECKPOINT_REJECTED",
      decision: "REJECT",
      status: "PENDING_RECONCILIATION",
      reason: "Needs stronger sources",
      policyVersion: null,
      reasonCode: null,
    })
  })

  it("keeps publication history and distinguishes legacy ledger attribution", () => {
    const packageId = "00000000-0000-4000-8000-000000000003"
    const events: GovernanceHistoryEvent[] = projectGovernanceHistory({
      approvals: {
        narrative: {
          stage: "narrative",
          artifactSignature,
          dependencySignature,
          decidedAt,
          authority: "human",
          modified: true,
        },
      },
      checkpointReceipts: [],
      publication: publication([
        {
          packageId,
          revision: 1,
          savedAt: decidedAt,
          decision: {
            action: "REJECT",
            authority: "human",
            reason: "Revise title",
            decidedAt,
            artifactSignature,
            dependencySignature,
          },
        },
      ]),
    }).events
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          eventName: "STAGE_APPROVED",
          actorSource: "unattributed-existing-ledger",
          status: "CURRENT_LEDGER_RECORD",
        }),
        expect.objectContaining({
          eventName: "PUBLICATION_REJECTED",
          target: `publication:${packageId}@1`,
          status: "HISTORICAL_PACKAGE_VERSION",
        }),
      ]),
    )
  })
})
