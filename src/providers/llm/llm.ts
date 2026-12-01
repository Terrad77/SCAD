export interface LLMRequest {
  /** System-level instruction such as role and output constraints. */
  system?: string
  /** The task-specific user prompt. */
  prompt: string
  /** Request a JSON object; providers use native mode where available. */
  format?: "json"
  /** Native constrained output format, when the provider supports it. */
  jsonSchema?: LLMJsonSchema
  /** Upper bound for generated tokens, when the provider supports per-request limits. */
  maxOutputTokens?: number
  model?: string
  /** Provider-neutral metadata (e.g. pipeline stage) that mock providers can key on. */
  meta?: Record<string, string>
}

export interface LLMResponse {
  text: string
  /** Provider-reported usage for this generation request, when available. */
  usage?: LLMTokenUsage
  /** Effective per-request output token ceiling, when known. */
  maxOutputTokens?: number
  /** True only when the provider accepted and applied the supplied JSON Schema. */
  jsonSchemaApplied?: boolean
  /** Normalized reason generation stopped. Providers may omit this when unavailable. */
  finishReason?: LLMFinishReason
  /** Provider's original finish reason for diagnostics. */
  providerFinishReason?: string
  /** Refusal explanation, when the provider supplies one. */
  refusal?: string
}

export interface LLMTokenUsage {
  inputTokens?: number
  outputTokens?: number
}

export interface LLMUsageObservation {
  stage: string
  usage?: LLMTokenUsage
  maxOutputTokens?: number
  finishReason?: LLMFinishReason
  providerFinishReason?: string
}

export type LLMFinishReason = "stop" | "length" | "refusal" | "other"

export function normalizeLLMFinishReason(reason: unknown): LLMFinishReason | undefined {
  if (typeof reason !== "string" || reason.length === 0) return undefined
  if (["stop", "end_turn", "stop_sequence"].includes(reason)) return "stop"
  if (["length", "max_tokens", "model_context_window_exceeded"].includes(reason)) {
    return "length"
  }
  if (reason === "refusal") return "refusal"
  return "other"
}

export function normalizeLLMTokenUsage(input: unknown, output: unknown): LLMTokenUsage | undefined {
  const inputTokens = isTokenCount(input) ? input : undefined
  const outputTokens = isTokenCount(output) ? output : undefined
  if (inputTokens === undefined && outputTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  }
}

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

export interface LLMJsonSchema {
  name: string
  schema: Record<string, unknown>
}

export interface LLMProviderCapabilities {
  /** Provider supports constrained JSON Schema output for compatible models. */
  jsonSchema?: boolean
  /** Provider can apply a per-request generated-token limit. */
  maxOutputTokens?: boolean
}

/**
 * Provider abstraction. SCAD must never be coupled to a single AI vendor.
 * OpenAI, Anthropic, local servers and mock providers implement this interface.
 */
export interface LLMProvider {
  readonly capabilities?: LLMProviderCapabilities
  /**
   * Generate one response. Implementations own transport concerns such as
   * timeouts and transient network retries; callers may retry invalid output,
   * but must not retry a failed provider call.
   */
  generate(request: LLMRequest): Promise<LLMResponse>
}
