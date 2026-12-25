# AI model research (25 December 2026)

This is a summary of two research passes run on live sources on 25 December 2026. Prices are in US dollars, at standard paid-tier rates. Every figure comes from the cited pages; nothing is estimated except the cost-per-call arithmetic.

## 1. Autofill

**Assumptions:**
- About 4,000 input tokens per call, of which 3,500 are a reusable cached prefix.
- About 50 output tokens.
- Reasoning set to none or minimal.

**Benchmarks used, best predictor first:**
1. **LMArena Text, style-controlled** (official Hugging Face dataset, 24 December 2026). Human preference on conversational replies. Most scores were measured at high reasoning effort, so low-reasoning quality is somewhat overstated.
2. **SEA-HELM** (AI Singapore, 24 November 2026). Indonesian ability; formal tasks.
3. **Artificial Analysis** for speed. Its headline latencies include very long prompts, so use them for ranking only.

There is no maintained leaderboard for personal-style or next-message prediction. Phase 4 builds its own evaluation from the owner's chats (authorship similarity plus a pairwise judge).

| Model, setting | $/1M in / cached / out | Cost per 1k calls | LMArena | Notes |
|---|---|---|---|---|
| Gemma 4 E2B or SEA-LION v5 E4B on the iPhone | $0 | $0 | n/a | Private, about 1–2 s per call, much weaker. Apple's on-device model has no Indonesian |
| **GPT-6 Luna, reasoning none** | 0.10 / 0.01 / 0.50 | **$0.11** | 1441 | **Chosen.** About 1.1 s to first token |
| Gemini 3.5 Flash-Lite, minimal | 0.30 / 0.03 / 2.50 | $0.38 | 1455 | Statistically tied with Luna |
| GPT-6.1 Terra, reasoning none | 1.00 / 0.05 / 5.00 | $0.93 | 1474 | |
| Gemini Helium, minimal | 1.50 / 0.075 / 7.50 | $1.39 plus thinking | 1497 | Highest quality at low reasoning |
| Claude Haiku 5.5 | 0.10 / 0.01 / 0.50 | $0.11 | 1424 | Dominated by Luna |

**Design implication:** suggested replies to an incoming message can be computed when it arrives, so they are not latency-critical. Only the grey text while typing needs a model that answers in under a second.

## 2. Ask your chats (question answering with a search tool)

**Assumptions:**
- 20,000 input tokens per question, 70% of them cached.
- 500 answer tokens plus about 2,000 reasoning tokens.

**Benchmarks used, best predictor first:**
1. **FACTS Search** (Kaggle, Nov–Dec 2026). Multi-hop question answering with a search tool.
2. **FACTS Grounding v2.** Faithfulness to the provided documents.
3. **AA-Omniscience non-hallucination rate.** Willingness to abstain.

FACTS is run by Google with Gemini models as judges, so it may favour Gemini. Differences under about 1.5 points are noise.

| Model | Cost per 1k questions | FACTS Search | FACTS Grounding | Notes |
|---|---|---|---|---|
| **GPT-6 Luna** | **$2.14** | 86.8 | 76.7 | **Chosen.** Weakest at abstaining; test this explicitly |
| DeepSeek V4.1 Flash on a US host (Fireworks, zero retention) | about $2.44 | 89.9 (older build) | n/a | Verbose. Never use the first-party API for private data (stored in the PRC, trains by default) |
| GPT-6.1 Terra | $20.70 | 92.7 | **84.2** | Best Grounding; slow (61 tok/s) |
| Gemini Helium | $28.80 | 95.5 | 80.9 | Fastest of the strong models |
| Gemini Neon | $57.60 | **96.2** | 81.6 | Top, but within noise of Helium |

## 3. Data policies (API)

- **OpenAI:** no training by default. Abuse logs kept up to 30 days. Zero data retention by approval.
- **Google Gemini:** the free tier trains on your data and humans may review it, so never use it for this. Paid tier: no training; logs kept 55 days (7 days available on newer projects).
- **Anthropic:** no training. Retention depends on the model.
- **DeepSeek first-party:** stored in the PRC, used for training. Avoid.

## 4. Main sources

- LMArena: https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset
- SEA-HELM: https://leaderboard.sea-lion.ai/
- Artificial Analysis: https://artificialanalysis.ai/
- FACTS Search: https://www.kaggle.com/api/v1/benchmarks/google/facts-search/leaderboard
- FACTS Grounding: https://www.kaggle.com/api/v1/benchmarks/google/facts-grounding/leaderboard
- OpenAI pricing: https://developers.openai.com/api/docs/pricing
- OpenAI data use: https://developers.openai.com/api/docs/guides/your-data
- Gemini pricing: https://aistudio.google.com/docs/pricing
- Gemini terms: https://aistudio.google.com/docs/terms
- Fireworks data handling: https://docs.fireworks.ai/guides/security_compliance/data_handling
- EmbeddingGemma 2: https://blog.google/innovation-and-ai/technology/developers-tools/embeddinggemma-2/ and https://huggingface.co/google/embeddinggemma-2
