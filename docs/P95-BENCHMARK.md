# WOWMAX Open Aggregation API — p95 Latency Benchmark

End-to-end latency measured **through `@wowmax/sdk`** (`WowmaxClient.getQuote` → gateway → Stellar router → response) — the path a real integrator experiences.

## Environment

- Date (UTC): 2026-06-15T08:13:07.611Z
- Base URL: https://api-gateway.wowmax.exchange
- SDK: @wowmax/sdk@0.1.0
- Iterations/case: 200 (warmup 10, discarded)
- Concurrency: 1, inter-request delay: 200 ms
- Client host: v20.20.2 on linux/x64
- Note: latency is client→gateway→router→client from the benchmark host; a geographically distant client sees additional network RTT.

## Results (latency in ms)

| Case | n | p50 | p90 | p95 | p99 | min | max | mean | stddev | err % |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| XLM->USDC 100 | 200 | 464.26 | 497.88 | 519.06 | 1644.12 | 423.67 | 1865.4 | 498.07 | 191.7 | 0 |
| XLM->AQUA 100 | 200 | 666.47 | 746.12 | 839.55 | 1903.62 | 591.08 | 1987.81 | 718.85 | 230.89 | 0 |
| USDC->XLM 10 | 200 | 432.05 | 488.08 | 554.58 | 1701.99 | 400.71 | 1935.42 | 473.36 | 200.44 | 0 |
| **overall** | 600 | 470.82 | 701.33 | **746.12** | 1772.58 | 400.71 | 1987.81 | 563.43 | 235.78 | 0 |

## Method

- Each case runs sequentially (or with the configured concurrency) via the published SDK over HTTP. High-resolution `performance.now()` brackets each call. Percentiles are nearest-rank over successful calls.
- Reproduce: `node bench/bench.mjs --iterations 200` from the SDK repo root.
