import { afterEach, describe, expect, it, vi } from "vitest"
import { createLLMProvider, parseOutputTokenBudgets } from "../src/providers/llm/factory.js"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("per-stage LLM output budgets", () => {
  it("parses only positive whole-number values from a JSON object", () => {
    expect(parseOutputTokenBudgets('{"research-plan":2048,"narrative":8192}')).toEqual({
      "research-plan": 2048,
      narrative: 8192,
    })
    expect(parseOutputTokenBudgets(undefined)).toBeUndefined()
    expect(() => parseOutputTokenBudgets("[]")).toThrow(/must be a JSON object/)
    expect(() => parseOutputTokenBudgets('{"narrative":0}')).toThrow(/positive whole-number/)
  })

  it("applies the matching stage budget through the provider factory", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ response: "{}", done_reason: "stop" }), { status: 200 }),
      )
    vi.stubGlobal("fetch", fetchMock)
    const instance = createLLMProvider({
      provider: "ollama",
      ollamaModel: "local-test",
      outputTokenBudgets: { narrative: 8192, claims: 2048 },
    })

    await instance.provider.generate({
      prompt: "Generate script",
      meta: { stage: "narrative" },
    })

    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "")) as {
      options?: { num_predict?: number }
    }
    expect(payload.options?.num_predict).toBe(8192)
  })

  it("prefers an explicit request cap over the stage default", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ response: "{}", done_reason: "stop" }), { status: 200 }),
      )
    vi.stubGlobal("fetch", fetchMock)
    const instance = createLLMProvider({
      provider: "ollama",
      ollamaModel: "local-test",
      outputTokenBudgets: { narrative: 8192 },
    })

    await instance.provider.generate({
      prompt: "Generate script",
      maxOutputTokens: 4096,
      meta: { stage: "narrative" },
    })

    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "")) as {
      options?: { num_predict?: number }
    }
    expect(payload.options?.num_predict).toBe(4096)
  })

  it("does not wrap providers that cannot enforce per-request caps", () => {
    const instance = createLLMProvider({
      provider: "opencode",
      outputTokenBudgets: { narrative: 8192 },
    })
    expect(instance.provider.capabilities?.maxOutputTokens).toBeUndefined()
  })
})
