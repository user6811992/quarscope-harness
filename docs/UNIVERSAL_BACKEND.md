# Universal Inference Engine — Decision Record

**Status:** Planning only. No implementation, no integration changes, nothing pushed.
**Date:** 2026-11-26 (runtime selection research added 2026-11-27)
**Update 2026-12-12:** Ollama is no longer a supported backend or the reference runtime.
llama.cpp is the reference; vLLM, SGLang, LM Studio, LocalAI, KoboldCpp and Strata are
supported through the OpenAI-compatible adapter. The comparison below is historical.
**Scope:** A universal local inference engine that is *eventually* integrated into QuarScope Harness.

## Purpose

This record captures the architectural decision for a universal inference backend and the constraints that drove it. The engine is to be built and tested independently first; harness integration is a separate, later discussion.

## Problem statement

Ollama was the only local runtime previously used. It could not run every model needed — in particular certain special quantized and uncensored models used locally. The goal is a "all in one" engine that:

- Runs on cross-platform OSes with NVIDIA, AMD, and Intel GPUs (Apple Metal implied for macOS).
- Runs the majority of models, especially GGUF quantizations and uncensored finetunes.
- Exposes one API the harness can consume, while staying local-first and privacy-focused.

## Requirements gathered

| Question | Answer | Implication |
|---|---|---|
| GPU brands + OS at launch | Cross-platform; NVIDIA, AMD, Intel (Apple on macOS) | Per-vendor builds required; "one binary everywhere" is not viable |
| Model coverage | Majority of models, with emphasis on special GGUF quants and uncensored finetunes | Model coverage is the primary success metric; favors llama.cpp direct over Ollama |
| "Special quantized" clarified | **GGUF quants** (Q4_K_M, IQ2_XXS, TQ2, etc.) — *not* EXL2/AWQ/GPTQ/FP8 | llama.cpp covers the requirement; no alternate-runtime hook needed in v1 |
| Concurrency | One local agent typically; others may want more | llama.cpp's weaker batching is acceptable for v1; keep an upgrade path |
| Cloud fallback | Not off the table, but local-first and privacy-focused | Cloud is an opt-in adapter behind an interface, off by default |

## Decision

**Architecture 2 as the core — llama.cpp/ggml — with a thin Architecture-1-style broker retained as an extension point, not built in v1.**

Rationale:

- **Model coverage is decisive.** Ollama is a curated wrapper over llama.cpp: it accepts only GGUF with recognized metadata, supports a limited architecture set, and bakes chat templates into Modelfiles. Uncensored finetunes and unusual quantizations commonly fail there. Running llama.cpp directly removes those restrictions — broad GGUF architecture support, exotic quant types, and `--chat-template` injection for models with missing or broken templates. This directly addresses the gap that motivated the project.
- **GPU brands are handled by ggml.** CUDA, Metal, Vulkan, SYCL, and HIP/ROCm backends already exist and are selected at build time.
- **Concurrency needs are modest.** A single local agent means llama.cpp is sufficient; a future vLLM route can serve power users without affecting v1.
- **Privacy-first fits a local core.** Cloud stays behind an opt-in adapter, disabled by default.

The two candidate architectures considered were:

1. **Runtime broker / smart gateway** — detect hardware, pick and launch the best available runtime, expose one unified endpoint. Highest value-per-effort for a quick "all in one" experience, but requires maintaining N adapters and multiplies normalization bugs (e.g. special-token leakage).
2. **llama.cpp/ggml core** — one embedded engine with a model manager and packaging around it. Chosen as the core for its single normalization point and superior GGUF model coverage.

They are not mutually exclusive; the chosen design is Architecture 2 with a small Architecture-1-style hook reserved for future cloud fallback or vLLM-class concurrency.

## Build matrix (v1)

Vulkan covers AMD and Intel on both Windows and Linux, so native ROCm/HIP and SYCL builds are deferred.

| Build | Covers | Priority |
|---|---|---|
| CUDA | NVIDIA (best performance) | v1 |
| Vulkan | AMD, Intel, NVIDIA fallback — all OSes | v1 |
| Metal | Apple Silicon / macOS | v1 |
| ROCm/HIP native | AMD Linux optimization | later |
| SYCL native | Intel Linux optimization | later |

## Runtime selection

The decision to build on llama.cpp/ggml does not specify *which* llama.cpp. The active forks were surveyed in November 2026; the shortlist below is ranked against the requirements above.

| Candidate | What it is | Cross-platform GPU | Harness API fit | GGUF quant coverage | Verdict |
|---|---|---|---|---|---|
| **Upstream llama.cpp** (`ggml-org/llama.cpp`) | The engine itself | CUDA, Vulkan, Metal, SYCL, HIP/ROCm | `llama-server` is OpenAI-compatible — already supported via `BACKEND_TYPE=llamacpp` | Broad mainline quants, fast new-architecture support | **Best core** |
| **KoboldCpp** (`LostRuins/koboldcpp`) | Single-file wrapper around llama.cpp | CUDA, HIP, Vulkan, SYCL, Metal, hybrid CPU/GPU | Natively emulates both OpenAI `/v1/` and Ollama `/api/chat`, `/api/tags` on one port | Mainline GGUF + custom templates + advanced samplers | **Best serving-layer shortcut** |
| **ik_llama.cpp** (`ikawrakow`) | Performance/quant fork | CPU and CUDA are the only *supported* backends; the project explicitly asks for no ROCm/Vulkan/Metal issues | Its `llama-server` is OpenAI-compatible | Widest exotic quant set: IQK, trellis, NVFP4_KS, ternary/bitnet | **Specialist, not v1 core** |
| **llamafile** | Single-file executable with the model baked in | Six OSes | OpenAI-compatible | Fixed model per file | Poor fit — no arbitrary model loading |
| **Ollama's vendored fork** | Go wrapper + scheduler | CUDA/ROCm/Metal | Native Ollama API | Curated, with architecture blocklists (e.g. qwen35 forced to 1 parallel) | This is the problem being solved |
| Narrow forks (`llama.cpp-mach`, `rx7900-xtx`, `pxq_llama`, `DavideWasTaken`) | Model- or vendor-specific | Varies | Varies | Varies | Not general-purpose |

Notes on the three that matter:

- **Upstream llama.cpp** remains the recommended core. It covers all four target GPU brands through build flags, has the most active architecture support and mainline GGUF quant coverage (including IQ and TQ types), and its `llama-server` already speaks the harness's OpenAI dialect. Fork innovations — including some of ikawrakow's quant work as of March 2026 — keep flowing upstream, so waiting often delivers a feature without owning a fork.
- **KoboldCpp** is the most interesting serving-layer find: single-file cross-platform distribution, `--jinja` / `--jinjatools` template rendering plus `AutoGuess`, advanced samplers well suited to uncensored finetunes, RPC, multi-GPU, and MCP/web-search tools. Its Ollama emulation is a bonus rather than a requirement, since the harness already uses the OpenAI dialect for `llamacpp`. Caveats: its docs state that not every feature of the emulated servers is supported; it is a Python application rather than a clean embeddable core; and there are known concurrency/queueing edge cases (e.g. hangs at certain prompt lengths with `parallelrequests: 1`).
- **ik_llama.cpp** is very actively developed (README updated 2026-11-17) with genuinely broad GGUF quant support, MoE expert caching, low-VRAM tricks, and speculative decoding. However its README states that only CPU and CUDA are fully functional and performant, and explicitly declines ROCm/Vulkan/Metal issues. That disqualifies it as the cross-platform v1 core. Track it as an optional "advanced engine" for NVIDIA users later, especially as its quant work lands upstream.

**Recommendation:** upstream llama.cpp as the core with the three-build matrix below; evaluate KoboldCpp before writing a wrapper, since it may cover most packaging and API-emulation needs; keep ik_llama.cpp as an opt-in advanced engine for post-v1 NVIDIA users.

Before adopting KoboldCpp as the serving layer, validate three things against the harness contract from issues #168/#171: exact tool-call argument streaming and merging, `done` event and token-accounting shape, and special-token/template leakage with uncensored finetunes. These are the places where an API emulation tends to diverge.

Sources: [KoboldCpp API overview](https://koboldcpp.net/docs/api/overview), [ik_llama.cpp README](https://github.com/ikawrakow/ik_llama.cpp/blob/main/README.md), [Ollama scheduling discussion](https://github.com/ollama/ollama/pulls/17144).

## v1 scope

**In**

- Upstream llama.cpp/ggml core, three builds (CUDA, Vulkan, Metal) — see Runtime selection
- GGUF loading with broad architecture support, including special quantization schemes
- Custom chat-template injection for finetunes with missing/broken templates
- OpenAI-compatible `/v1/chat/completions` with SSE streaming and tool calls
- Model manager: pull/list/remove by Hugging Face repo or local file path
- Hardware detection → backend selection
- Harness-shaped responses: `content`, `tool_calls`, `eval_count`, `prompt_eval_count`, `done` events
- Conservative token handling so no template tokens leak into replies (see issues #168/#171)
- CLI + config file; no telemetry or phone-home

**Out of v1**

- EXL2/AWQ/GPTQ/FP8 model formats — deferred to post-v1 exploration; v1 requirement is GGUF quants only (see Future work)
- Cloud fallback — interface stub only, off by default
- Continuous batching / vLLM-class concurrency
- Native ROCm/HIP and SYCL builds
- Distributed / multi-node inference
- In-process harness addon
- Training / fine-tuning

## Future work (post-v1)

These are explicitly deferred, not rejected. They are to be explored only after v1 is built and running:

- **EXL2/AWQ/GPTQ/FP8 model formats** — requires evaluating an alternate runtime (e.g. exllamav3 or vLLM) and, if adopted, adding a routing hook to the engine. The v1 architecture deliberately leaves room for this without building it now.
- Cloud fallback adapter (opt-in)
- Continuous batching / vLLM-class concurrency for multi-session users
- Native ROCm/HIP and SYCL builds for peak vendor performance
- Distributed / multi-node inference
- In-process harness addon

## Integration strategy

The harness already has a `llamacpp` backend type that speaks OpenAI-compatible HTTP. Any engine that mimics `llama-server` can be pointed at today with **zero harness code changes**:

```
BACKEND_TYPE=llamacpp
BACKEND_URL=http://127.0.0.1:8081
```

Therefore the pre-integration test phase is a compatibility validation. If it passes, integration may be limited to adding one provider catalog entry in `src/providers.js`, or no change at all.

## Pre-integration test matrix

Perform all of this without modifying harness code:

1. **Contract tests** — replay the exact request shapes from `src/backends/index.js`; assert normalized responses.
2. **Streaming edge cases** — tokens split across chunk boundaries, `[DONE]`, tool-call argument concatenation, `done` events (source of issue #168).
3. **Backend matrix** — each of the three builds × a standard Llama, a Gemma with a custom template, an uncensored finetune, and an unusual quant.
4. **Failure cases** — missing model, OOM, port conflict, health check, circuit breaker behavior.
5. **Live harness run** — set the two env vars, run the harness suite plus `/eval` and `/bench`.

Anything failing here is fixed in the engine, not the harness, preserving the separation between the two projects.

## Next steps

1. Confirm runtime selection (see Runtime selection), then build the engine independently per the v1 scope above.
2. Run the full pre-integration test matrix.
3. Only then revisit harness integration and decide whether a provider entry or any code change is needed.
4. After v1 is up and running, explore the deferred items in Future work — starting with EXL2/AWQ/GPTQ/FP8 support if still desired.

No implementation or push has been authorized at the time of writing.
