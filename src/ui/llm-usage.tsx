import type { ProjectRunLLMUsage } from "../application/project-runs.js"

const stageNames: Record<string, string> = {
  research: "Research",
  claims: "Claims",
  hypotheses: "Hypotheses",
  factCheck: "Fact check",
  epistemicPreparation: "Epistemic preparation",
  reasoningContext: "Reasoning context",
  narrative: "Script",
  visual: "Visual plan",
  selfCheck: "Self-check",
  "research-plan": "Research plan",
}
const count = (value: number | undefined) => value?.toLocaleString() ?? "—"

export function LLMUsage({ rows }: { rows: ProjectRunLLMUsage[] }) {
  if (!rows.length) return null
  return (
    <details className="llm-usage">
      <summary>LLM token usage ({rows.length} stages)</summary>
      <div
        className="llm-usage-scroll"
        role="region"
        aria-label="LLM token usage by stage"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">Calls</th>
              <th scope="col">Input total</th>
              <th scope="col">Output total</th>
              <th scope="col">Peak / per-call limit</th>
              <th scope="col">Truncated</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.stage}>
                <th scope="row">{stageNames[row.stage] ?? row.stage}</th>
                <td>{row.calls}</td>
                <td>{row.inputTokens === undefined ? "Not reported" : count(row.inputTokens)}</td>
                <td>{row.outputTokens === undefined ? "Not reported" : count(row.outputTokens)}</td>
                <td>
                  {row.peakOutputTokens === undefined && row.outputTokenLimit === undefined
                    ? "Not reported"
                    : `${count(row.peakOutputTokens)} / ${count(row.outputTokenLimit)}`}
                </td>
                <td>{row.truncatedCalls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Totals add provider-reported token counts across calls. Limits apply to each call.
      </p>
    </details>
  )
}
