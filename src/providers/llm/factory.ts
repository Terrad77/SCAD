import type { LLMProvider, LLMRequest, LLMResponse } from "./llm.js"
import { OpenCodeProvider } from "./opencode.js"
import { OllamaProvider } from "./ollama.js"
import { OpenAIProvider } from "./openai.js"
import { AnthropicProvider } from "./anthropic.js"
import { MockLLMProvider } from "./mock.js"
import { DEMO_STAGE_RESPONSES } from "./mockFixtures.js"

export interface LLMInstance {
  provider: LLMProvider
  name: string
  model?: string
}

export interface LLMFactoryConfig {
  provider: string
  opencodeModel?: string
  ollamaBaseUrl?: string
  ollamaModel?: string
  openaiModel?: string
  anthropicModel?: string
  outputTokenBudgets?: Record<string, number>
}

class StageOutputBudgetProvider implements LLMProvider {
  readonly capabilities

  constructor(
    private readonly provider: LLMProvider,
    private readonly budgets: Record<string, number>,
  ) {
    this.capabilities = provider.capabilities
  }

  async generate(request: LLMRequest): Promise<LLMResponse> {
    const stage = request.meta?.stage
    const configuredBudget =
      stage && Object.hasOwn(this.budgets, stage) ? this.budgets[stage] : undefined
    const maxOutputTokens = request.maxOutputTokens ?? configuredBudget
    if (maxOutputTokens === undefined || !this.provider.capabilities?.maxOutputTokens) {
      return this.provider.generate(request)
    }
    const response = await this.provider.generate({ ...request, maxOutputTokens })
    return { ...response, maxOutputTokens: response.maxOutputTokens ?? maxOutputTokens }
  }
}

export function parseOutputTokenBudgets(
  raw: string | undefined,
): Record<string, number> | undefined {
  if (!raw) return undefined

  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    throw new Error("SCAD_LLM_OUTPUT_TOKEN_BUDGETS must be a JSON object of stage token limits")
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("SCAD_LLM_OUTPUT_TOKEN_BUDGETS must be a JSON object of stage token limits")
  }

  for (const [name, value] of Object.entries(parsed)) {
    if (!name || typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
      throw new Error(
        "SCAD_LLM_OUTPUT_TOKEN_BUDGETS values must be positive whole-number token limits",
      )
    }
  }
  return parsed as Record<string, number>
}

function withOutputTokenBudgets(
  instance: LLMInstance,
  budgets: Record<string, number> | undefined,
): LLMInstance {
  if (!budgets || !instance.provider.capabilities?.maxOutputTokens) return instance
  return {
    ...instance,
    provider: new StageOutputBudgetProvider(instance.provider, budgets),
  }
}

export function createLLMProvider(config: LLMFactoryConfig): LLMInstance {
  switch (config.provider) {
    case "ollama": {
      const provider = new OllamaProvider({
        baseUrl: config.ollamaBaseUrl,
        model: config.ollamaModel,
      })
      return withOutputTokenBudgets(
        { provider, name: "ollama", model: config.ollamaModel },
        config.outputTokenBudgets,
      )
    }
    case "openai": {
      const provider = new OpenAIProvider({ model: config.openaiModel })
      return withOutputTokenBudgets(
        { provider, name: "openai", model: config.openaiModel },
        config.outputTokenBudgets,
      )
    }
    case "anthropic": {
      const provider = new AnthropicProvider({ model: config.anthropicModel })
      return withOutputTokenBudgets(
        { provider, name: "anthropic", model: config.anthropicModel },
        config.outputTokenBudgets,
      )
    }
    case "mock": {
      // Serve canned demo output per stage so the CLI works fully offline.
      const provider = new MockLLMProvider((request: LLMRequest) => {
        const json = DEMO_STAGE_RESPONSES[request.meta?.stage ?? ""]
        return json ? { text: json } : null
      })
      return withOutputTokenBudgets({ provider, name: "mock" }, config.outputTokenBudgets)
    }
    case "opencode":
    default: {
      const provider = new OpenCodeProvider({ model: config.opencodeModel })
      return withOutputTokenBudgets(
        { provider, name: "opencode", model: config.opencodeModel },
        config.outputTokenBudgets,
      )
    }
  }
}
