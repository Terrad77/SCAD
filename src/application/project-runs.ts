import { renameWithRetry } from "../core/memory/atomic-replace.js"
import {
  CheckpointSchema,
  ReviewDecisionSchema,
  ReviewRequestSchema,
  ValidatedReviewReceiptSchema,
  type ReviewReceipt,
  readCheckpointReview,
  decideCheckpoint,
  assertCheckpointResumable,
} from "./project-reviews.js"
import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { z } from "zod"
import { runDocumentaryPipeline, type DocumentaryOptions } from "../core/documentary.js"
import type { LLMUsageObservation } from "../providers/llm/llm.js"
import {
  StructuredError,
  StructuredInvalidOutputError,
  StructuredRefusalError,
  StructuredTruncationError,
} from "../core/structured-agent.js"
import { contentSignature } from "../core/production/approval.js"
import { JsonMemoryStore } from "../core/memory/json-memory.js"
import { assertNoPendingProductionRevision } from "../core/production/revisions.js"
import { projectDir } from "../storage/project-store.js"
import {
  providerFromEnv,
  searchProviderFromEnv,
  contentProviderFromEnv,
  referenceDateFromEnv,
  researchFromEnv,
  outputArtifacts,
} from "../cli/cli.js"
import { ProjectReader, ViewerError } from "./project-reader.js"
import type { GovernanceActor } from "../core/governance/policy.js"
import { validateProjectId, withProjectWrite } from "./project-write-coordinator.js"

const Request = z
  .object({
    requestId: z
      .string()
      .uuid()
      .transform((id) => id.toLowerCase()),
    expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
export const ResumeRequestSchema = Request.extend({ runId: z.string().uuid() }).strict()
export type ResumeRequest = z.infer<typeof ResumeRequestSchema>
const Run = z
  .object({
    id: z.string().uuid(),
    project: z.string(),
    owner: z.string().uuid(),
    expectedVersion: z.string(),
    resumeOf: z.string().uuid().optional(),
    state: z.enum(["RUNNING", "WAITING_REVIEW", "COMPLETED", "FAILED"]),
    stage: z.string().nullable(),
    checkpoint: CheckpointSchema.optional(),
    decision: ReviewDecisionSchema.optional(),
    startedAt: z.string(),
    updatedAt: z.string(),
    events: z.array(z.object({ at: z.string(), message: z.string() })).max(100),
    llmUsage: z
      .array(
        z.object({
          stage: z.string().min(1).max(100),
          calls: z.number().int().nonnegative(),
          reportedCalls: z.number().int().nonnegative(),
          inputTokens: z.number().int().nonnegative().optional(),
          outputTokens: z.number().int().nonnegative().optional(),
          outputTokenLimit: z.number().int().positive().optional(),
          peakOutputTokens: z.number().int().nonnegative().optional(),
          truncatedCalls: z.number().int().nonnegative(),
        }),
      )
      .max(32)
      .optional(),
  })
  .strict()
export type ProjectRun = z.infer<typeof Run>
export type ProjectRunLLMUsage = NonNullable<ProjectRun["llmUsage"]>[number]
export type RunView = { run: ProjectRun | null; owned: boolean; provider: string }
export type RunHistoryEntry = Omit<ProjectRun, "owner" | "expectedVersion"> & {
  latest: boolean
  execution: "ACTIVE" | "UNVERIFIED" | "STOPPED"
  parentMissing: boolean
}
export type RunHistoryPage = {
  entries: RunHistoryEntry[]
  nextCursor: string | null
  total: number
}
export type ReviewDecisionReceiptHistory = {
  runId: string
  stage: string
  receipt: ReviewReceipt
  status: "APPLIED" | "PENDING_RECONCILIATION"
}
export type RunExecutor = (
  options: Pick<
    DocumentaryOptions,
    "memoryDir" | "project" | "title" | "question" | "approvals" | "onStageStart" | "onLLMUsage"
  >,
) => Promise<void>
class CheckpointPending extends Error {}
function runFailureMessage(error: unknown): string {
  if (error instanceof StructuredRefusalError) {
    return `Run failed at ${error.stage}: the model refused the structured output.`
  }
  if (error instanceof StructuredTruncationError) {
    return `Run failed at ${error.stage}: the model response was truncated by its output limit.`
  }
  if (error instanceof StructuredInvalidOutputError) {
    return `Run failed at ${error.stage}: the model output did not match the required JSON schema after retries.`
  }
  if (error instanceof StructuredError) {
    return `Run failed at ${error.stage}: the LLM request failed. Check provider configuration and connectivity.`
  }
  return "Run failed. Inspect the project and server provider configuration before another run."
}
async function execute(options: Parameters<RunExecutor>[0]) {
  const result = await runDocumentaryPipeline({
    ...options,
    provider: providerFromEnv().provider,
    search: searchProviderFromEnv(),
    content: contentProviderFromEnv(),
    referenceDate: referenceDateFromEnv(),
    research: researchFromEnv(),
  })
  await outputArtifacts(projectDir(resolve(options.memoryDir, "../.."), options.project!), result)
}
async function safeDirectory(path: string) {
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(path)) !== path)
    throw new ViewerError(403, "UNSAFE_PATH", "Run journal directory is unsafe")
}
async function read(path: string): Promise<string | null> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024)
      throw new ViewerError(409, "RUN_JOURNAL_INVALID", "Run journal needs operator inspection")
    return await readFile(path, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}
async function atomic(path: string, value: unknown) {
  const temp = path + "." + randomUUID() + ".tmp"
  await writeFile(temp, typeof value === "string" ? value : JSON.stringify(value, null, 2), {
    flag: "wx",
  })
  await renameWithRetry(temp, path)
}
/** Owns jobs independently of browser requests. No machine approvals, force or automatic resume. */
export class ProjectRuns {
  private readonly owner = randomUUID()
  private readonly tasks = new Set<Promise<void>>()
  private readonly active = new Set<string>()
  private closing = false
  constructor(
    private readonly base: string,
    private readonly executor: RunExecutor = execute,
  ) {}
  private async folder(name: string, create = false) {
    validateProjectId(name)
    const root = await realpath(resolve(this.base))
    const journals = join(root, ".scad-runs")
    const folder = join(
      journals,
      createHash("sha256").update(name.normalize("NFC").toLowerCase()).digest("hex"),
    )
    if (create) await mkdir(journals, { recursive: true })
    try {
      await safeDirectory(journals)
    } catch (error) {
      if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    }
    if (create) await mkdir(folder, { recursive: true })
    try {
      await safeDirectory(folder)
    } catch (error) {
      if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    }
    return folder
  }
  private async load(folder: string, id: string): Promise<ProjectRun> {
    if (!z.string().uuid().safeParse(id).success)
      throw new ViewerError(409, "RUN_JOURNAL_INVALID", "Run journal needs operator inspection")
    const raw = await read(join(folder, id + ".json"))
    try {
      const run = Run.parse(JSON.parse(raw ?? "null"))
      if (run.id !== id) throw new Error("Run identity mismatch")
      return run
    } catch {
      throw new ViewerError(409, "RUN_JOURNAL_INVALID", "Run journal needs operator inspection")
    }
  }
  async status(name: string): Promise<RunView> {
    await new ProjectReader(this.base).read(name)
    const folder = await this.folder(name)
    const id = folder ? await read(join(folder, "latest.json")) : null
    const run = folder && id !== null ? await this.load(folder, id) : null
    return {
      run,
      owned: run?.owner === this.owner && this.active.has(run.id),
      provider: process.env.LLM_PROVIDER ?? "opencode",
    }
  }
  /** Bounded historical inspection, never a review/resume authority or recovery action. */
  async history(name: string, cursor?: string): Promise<RunHistoryPage> {
    if (cursor !== undefined && !z.string().uuid().safeParse(cursor).success)
      throw new ViewerError(400, "INVALID_CURSOR", "Refresh browser run history")
    await new ProjectReader(this.base).read(name)
    const folder = await this.folder(name)
    if (!folder) {
      if (cursor) throw new ViewerError(409, "HISTORY_CHANGED", "Run history changed. Refresh it.")
      return { entries: [], nextCursor: null, total: 0 }
    }
    const latest = await read(join(folder, "latest.json"))
    const names = await readdir(folder)
    const ids = names
      .filter(
        (file) => file.endsWith(".json") && z.string().uuid().safeParse(file.slice(0, -5)).success,
      )
      .map((file) => file.slice(0, -5))
    if (ids.length > 1000 || names.length > 5000)
      throw new ViewerError(
        413,
        "HISTORY_TOO_LARGE",
        "Run history exceeds the inspection limit; operator archiving is required",
      )
    const runs: ProjectRun[] = []
    let bytes = 0
    for (const id of ids) {
      const run = await this.load(folder, id)
      if (run.project !== name)
        throw new ViewerError(
          409,
          "RUN_JOURNAL_INVALID",
          "Run journal project identity does not match",
        )
      if (
        !Number.isFinite(Date.parse(run.startedAt)) ||
        !Number.isFinite(Date.parse(run.updatedAt))
      )
        throw new ViewerError(
          409,
          "RUN_JOURNAL_INVALID",
          "Run journal dates need operator inspection",
        )
      bytes += Buffer.byteLength(JSON.stringify(run))
      if (bytes > 16 * 1024 * 1024)
        throw new ViewerError(
          413,
          "HISTORY_TOO_LARGE",
          "Run history exceeds the 16 MB inspection limit",
        )
      runs.push(run)
    }
    if (
      latest !== (await read(join(folder, "latest.json"))) ||
      (runs.length > 0 && !runs.some((run) => run.id === latest)) ||
      (latest !== null && !runs.some((run) => run.id === latest))
    )
      throw new ViewerError(
        409,
        "HISTORY_CHANGED",
        "Run history changed or its latest pointer is invalid. Refresh or inspect the journal.",
      )
    runs.sort(
      (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.id.localeCompare(a.id),
    )
    const index = cursor ? runs.findIndex((run) => run.id === cursor) : -1
    if (cursor && index < 0)
      throw new ViewerError(409, "HISTORY_CHANGED", "Run history changed. Refresh it.")
    const page = runs.slice(index + 1, index + 11)
    return {
      total: runs.length,
      nextCursor: index + 11 < runs.length ? page.at(-1)!.id : null,
      entries: page.map((run) => {
        const { owner: _owner, expectedVersion: _version, ...entry } = run
        return {
          ...entry,
          latest: run.id === latest,
          execution:
            run.state === "RUNNING"
              ? run.owner === this.owner && this.active.has(run.id)
                ? "ACTIVE"
                : "UNVERIFIED"
              : "STOPPED",
          parentMissing: Boolean(
            run.resumeOf && !runs.some((parent) => parent.id === run.resumeOf),
          ),
        }
      }),
    }
  }
  /** Read the existing checkpoint receipts; this projection never repairs or writes them. */
  async decisionReceipts(name: string): Promise<ReviewDecisionReceiptHistory[]> {
    await new ProjectReader(this.base).read(name)
    const folder = await this.folder(name)
    if (!folder) return []
    const names = await readdir(folder)
    if (names.length > 5000)
      throw new ViewerError(
        413,
        "HISTORY_TOO_LARGE",
        "Run history exceeds the inspection limit; operator archiving is required",
      )
    const runIds = names
      .filter((file) => file.endsWith(".decision.json"))
      .map((file) => file.slice(0, -".decision.json".length))
    if (runIds.length > 1000)
      throw new ViewerError(
        413,
        "HISTORY_TOO_LARGE",
        "Run history exceeds the inspection limit; operator archiving is required",
      )
    const result: ReviewDecisionReceiptHistory[] = []
    let bytes = 0
    for (const runId of runIds) {
      if (!z.string().uuid().safeParse(runId).success)
        throw new ViewerError(409, "DECISION_INVALID", "Decision receipt needs operator inspection")
      const run = await this.load(folder, runId)
      if (run.project !== name)
        throw new ViewerError(
          409,
          "RUN_JOURNAL_INVALID",
          "Run journal project identity does not match",
        )
      const raw = await read(join(folder, runId + ".decision.json"))
      if (raw === null)
        throw new ViewerError(409, "DECISION_INVALID", "Decision receipt changed during inspection")
      bytes += Buffer.byteLength(raw)
      if (bytes > 16 * 1024 * 1024)
        throw new ViewerError(
          413,
          "HISTORY_TOO_LARGE",
          "Decision receipts exceed the inspection limit",
        )
      let receipt: ReviewReceipt
      try {
        receipt = ValidatedReviewReceiptSchema.parse(JSON.parse(raw))
      } catch {
        throw new ViewerError(409, "DECISION_INVALID", "Decision receipt needs operator inspection")
      }
      if (receipt.request.runId !== runId)
        throw new ViewerError(409, "DECISION_INVALID", "Decision receipt belongs to another run")
      const done = await read(join(folder, runId + ".decision-done.json"))
      if (
        done !== null &&
        (done !== contentSignature(receipt) ||
          !run.decision ||
          contentSignature(run.decision) !== contentSignature(receipt.decision))
      )
        throw new ViewerError(409, "DECISION_INVALID", "Decision receipt needs operator inspection")
      result.push({
        runId,
        stage: run.stage ?? "unknown",
        receipt,
        status: done === null ? "PENDING_RECONCILIATION" : "APPLIED",
      })
    }
    return result.sort(
      (a, b) => Date.parse(b.receipt.decision.decidedAt) - Date.parse(a.receipt.decision.decidedAt),
    )
  }
  async start(name: string, input: unknown): Promise<ProjectRun> {
    return this.launch(name, input, false)
  }
  async resume(name: string, input: unknown): Promise<ProjectRun> {
    return this.launch(name, input, true)
  }
  private async launch(name: string, input: unknown, continuation: boolean): Promise<ProjectRun> {
    const parsed = (continuation ? ResumeRequestSchema : Request).safeParse(input)
    if (!parsed.success)
      throw new ViewerError(400, "INVALID_INPUT", "Refresh the project before starting a run")
    if (this.closing)
      throw new ViewerError(503, "SERVER_CLOSING", "The workspace server is stopping")
    const request = parsed.data
    const resumeOf = "runId" in request ? (request.runId as string) : undefined
    const matchesRequest = (saved: ProjectRun) =>
      saved.expectedVersion === request.expectedVersion &&
      saved.project === name &&
      saved.resumeOf === resumeOf
    const priorFolder = await this.folder(name)
    if (priorFolder && (await read(join(priorFolder, request.requestId + ".json"))) !== null) {
      const saved = await this.load(priorFolder, request.requestId)
      if (!matchesRequest(saved))
        throw new ViewerError(
          409,
          "REQUEST_CONFLICT",
          "Run request identity conflicts with saved content",
        )
      return saved
    }
    let admit!: (run: ProjectRun) => void
    let decline!: (error: unknown) => void
    const admitted = new Promise<ProjectRun>((resolve, reject) => {
      admit = resolve
      decline = reject
    })
    const task = withProjectWrite(this.base, name, "pipeline", async () => {
      const snapshot = await new ProjectReader(this.base).read(name)
      const folder = (await this.folder(name, true))!
      const previous = await read(join(folder, request.requestId + ".json"))
      if (previous !== null) {
        const saved = await this.load(folder, request.requestId)
        if (!matchesRequest(saved))
          throw new ViewerError(
            409,
            "REQUEST_CONFLICT",
            "Run request identity conflicts with saved content",
          )
        admit(saved)
        return
      }
      const latestId = await read(join(folder, "latest.json"))
      if (latestId !== null) {
        const latest = await this.load(folder, latestId)
        if (resumeOf) {
          if (latest.id !== resumeOf)
            throw new ViewerError(
              409,
              "CHECKPOINT_CHANGED",
              "A newer run exists. Check run status before continuing",
            )
          await assertCheckpointResumable(this.base, name, folder, latest)
        } else if (["RUNNING", "WAITING_REVIEW"].includes(latest.state))
          throw new ViewerError(
            409,
            "RUN_NEEDS_ATTENTION",
            "The previous run requires review or operator recovery; no new run was started",
          )
      }
      if (resumeOf && latestId === null)
        throw new ViewerError(409, "RESUME_NOT_AVAILABLE", "No checkpoint is available")
      if (snapshot.readVersion !== request.expectedVersion)
        throw new ViewerError(409, "SNAPSHOT_CHANGED", "Project changed. Refresh before starting")
      if (!snapshot.meta?.question.trim())
        throw new ViewerError(409, "QUESTION_REQUIRED", "Save a research question before running")
      if (
        Object.values(snapshot.files).some((file) =>
          ["CORRUPT", "UNREADABLE"].includes(file.status),
        )
      )
        throw new ViewerError(
          409,
          "PROJECT_INVALID",
          "Repair unreadable or invalid project files before running",
        )
      const dir = projectDir(await realpath(resolve(this.base)), name)
      await safeDirectory(dir.memoryDir)
      await safeDirectory(dir.outputDir)
      for (const directory of [dir.memoryDir, dir.outputDir]) {
        for (const entry of await readdir(directory)) {
          const info = await lstat(join(directory, entry))
          if (!info.isFile() || info.isSymbolicLink())
            throw new ViewerError(403, "UNSAFE_PATH", "Project contains unsafe artifact entries")
        }
      }
      await assertNoPendingProductionRevision(new JsonMemoryStore(dir.memoryDir))
      const now = new Date().toISOString()
      const run: ProjectRun = {
        id: request.requestId,
        project: name,
        owner: this.owner,
        expectedVersion: request.expectedVersion,
        ...(resumeOf ? { resumeOf } : {}),
        state: "RUNNING",
        stage: null,
        startedAt: now,
        updatedAt: now,
        events: [
          {
            at: now,
            message: resumeOf
              ? "Explicit continuation of " + resumeOf + ". Human checkpoints remain required."
              : "Run started. Human checkpoints remain required.",
          },
        ],
      }
      const save = async (message: string) => {
        run.updatedAt = new Date().toISOString()
        run.events.push({ at: run.updatedAt, message })
        run.events = run.events.slice(-100)
        await atomic(join(folder, run.id + ".json"), run)
      }
      const saveUsage = async (observation: LLMUsageObservation) => {
        if (!run.llmUsage) run.llmUsage = []
        let usage = run.llmUsage.find((item) => item.stage === observation.stage)
        if (!usage) {
          usage = { stage: observation.stage, calls: 0, reportedCalls: 0, truncatedCalls: 0 }
          run.llmUsage.push(usage)
        }
        usage.calls += 1
        if (observation.usage) {
          usage.reportedCalls += 1
          if (observation.usage.inputTokens !== undefined)
            usage.inputTokens = (usage.inputTokens ?? 0) + observation.usage.inputTokens
          if (observation.usage.outputTokens !== undefined) {
            usage.outputTokens = (usage.outputTokens ?? 0) + observation.usage.outputTokens
            usage.peakOutputTokens = Math.max(
              usage.peakOutputTokens ?? 0,
              observation.usage.outputTokens,
            )
          }
        }
        if (observation.maxOutputTokens !== undefined)
          usage.outputTokenLimit = observation.maxOutputTokens
        if (observation.finishReason === "length") usage.truncatedCalls += 1
        run.updatedAt = new Date().toISOString()
        await atomic(join(folder, run.id + ".json"), run)
      }
      await atomic(join(folder, run.id + ".json"), run)
      await atomic(join(folder, "latest.json"), run.id)
      this.active.add(run.id)
      admit(structuredClone(run))
      try {
        await this.executor({
          memoryDir: dir.memoryDir,
          project: name,
          title: snapshot.meta.title,
          question: snapshot.meta.question,
          onStageStart: async (stage) => {
            run.stage = stage
            await save("Generating " + stage)
          },
          onLLMUsage: saveUsage,
          approvals: {
            review: async (stage, artifact, proposal) => {
              if (
                !proposal ||
                proposal.stage !== stage ||
                proposal.artifactSignature !== contentSignature(artifact)
              )
                throw new Error("Pipeline checkpoint identity is unavailable")
              run.checkpoint = {
                artifactSignature: contentSignature(artifact),
                dependencySignature: proposal.dependencySignature,
                inputSignature: contentSignature({
                  title: snapshot.meta!.title,
                  question: snapshot.meta!.question,
                }),
              }
              run.stage = stage
              run.state = "WAITING_REVIEW"
              await save(
                "Saved candidate requires human review: " +
                  stage +
                  " · " +
                  contentSignature(artifact),
              )
              throw new CheckpointPending()
            },
          },
        })
        run.state = "COMPLETED"
        await save("Pipeline finished. Completion does not certify the audit verdict.")
      } catch (error) {
        if (error instanceof CheckpointPending) return

        run.state = "FAILED"
        await save(runFailureMessage(error))
      }
    })
      .then(() => undefined)
      .catch((error) => {
        decline(error)
      })
    this.tasks.add(task)
    void task.finally(() => {
      this.tasks.delete(task)
      this.active.delete(request.requestId)
    })
    return admitted
  }
  async review(name: string) {
    const { run } = await this.status(name)
    const folder = await this.folder(name)
    if (!run || !folder)
      throw new ViewerError(409, "REVIEW_NOT_AVAILABLE", "No browser checkpoint is available")
    return readCheckpointReview(this.base, name, folder, run)
  }
  async decide(name: string, input: unknown, actor: GovernanceActor) {
    const parsed = ReviewRequestSchema.safeParse(input)
    if (!parsed.success)
      throw new ViewerError(
        400,
        "INVALID_DECISION",
        "Enter a valid decision and a reason for rejection",
      )
    if (this.closing)
      throw new ViewerError(503, "SERVER_CLOSING", "The workspace server is stopping")
    return withProjectWrite(this.base, name, "checkpoint-review", async () => {
      await new ProjectReader(this.base).read(name)
      const folder = await this.folder(name)
      if (!folder) throw new ViewerError(409, "REVIEW_NOT_AVAILABLE", "No checkpoint is available")
      const run = await this.load(folder, parsed.data.runId)
      if (run.project !== name)
        throw new ViewerError(409, "CHECKPOINT_CHANGED", "Checkpoint does not match the project")
      return decideCheckpoint(this.base, name, folder, run, parsed.data, actor)
    })
  }
  async close() {
    this.closing = true
    await Promise.all(this.tasks)
  }
}
