import {
  cmdInit,
  cmdList,
  cmdDocumentary,
  cmdReason,
  cmdProduction,
  cmdProductionRevision,
  cmdProductionIssues,
  cmdStage,
  cmdSources,
  cmdEvidence,
  cmdContradictions,
  cmdGaps,
  cmdTrace,
  cmdIntelligence,
  parseArgs,
  STAGE_COMMANDS,
} from "./cli.js"
import { fileURLToPath } from "node:url"

const USAGE =
  "Usage: scad <init|research|claims|hypotheses|factCheck|reasoningContext|narrative|visual|selfCheck|sources|evidence|gaps|contradictions|trace|intelligence|reason|production|documentary|viewer|list> [project-name] [quality|completeness|verify|contradictions|uncertainty|context|constraints|stale|audit] [--force] [--interactive] [--provider <mock|brave>]"

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv

  switch (command) {
    case "init": {
      const parsed = parseArgs(rest)
      return cmdInit(parsed.name, parsed.question ?? "", parsed.title ?? parsed.name ?? "")
    }
    case "viewer": {
      if (rest.length > 2 || (rest.length > 0 && rest[0] !== "--port"))
        throw new Error("Usage: scad viewer [--port 4311]")
      const port = rest[0] === "--port" ? Number(rest[1]) : 4311
      const { verifyViewerBuild } = await import("../build/viewer-artifacts.js")
      await verifyViewerBuild(fileURLToPath(new URL("../ui/", import.meta.url)))
      const { startViewer } = await import("../server/viewer-server.js")
      const viewer = await startViewer({
        dataDir: process.env.SCAD_DATA_DIR ?? "data/projects",
        port,
      })
      console.log(`[scad] Local viewer: ${viewer.url}`)
      const stop = () => {
        void viewer.close().then(() => {
          process.exitCode = 0
        })
      }
      process.once("SIGINT", stop)
      process.once("SIGTERM", stop)
      return 0
    }
    case "list":
      return cmdList()
    case "documentary": {
      const parsed = parseArgs(rest)
      return cmdDocumentary(
        parsed.name,
        parsed.question ?? "",
        parsed.title ?? parsed.name ?? "",
        parsed.force,
        parsed.interactive,
        parsed.provider,
      )
    }
    case "sources":
      return cmdSources(rest[0])
    case "evidence":
      return cmdEvidence(rest[0])
    case "gaps":
      return cmdGaps(rest[0])
    case "contradictions":
      return cmdContradictions(rest[0])
    case "trace":
      return cmdTrace(rest[0])
    case "intelligence":
      return cmdIntelligence(rest[0], rest[1])
    case "reason": {
      const parsed = parseArgs(rest)
      return cmdReason(parsed.name, parsed.force, parsed.provider, parsed.interactive)
    }
    case "production":
      if (rest[1] === "issues")
        return cmdProductionIssues(rest[0], rest[2], rest[3], rest[4], rest.slice(5).join(" "))
      if (["plan", "revise", "resume", "reject", "history", "diff"].includes(rest[1] ?? "")) {
        return cmdProductionRevision(rest[0], rest[1]!, rest[2], rest[3])
      }
      return cmdProduction(rest[0], rest[1])
    default: {
      if (command && STAGE_COMMANDS.has(command)) {
        const parsed = parseArgs(rest)
        return cmdStage(command, parsed.name, parsed.force, parsed.provider)
      }
      console.error(USAGE)
      return 1
    }
  }
}

export async function run(argv: string[]) {
  const code = await main(argv)
  process.exitCode = code
}
