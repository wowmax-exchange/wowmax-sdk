#!/usr/bin/env node
/**
 * End-to-end latency benchmark for the WOWMAX Open Aggregation API, measured
 * THROUGH @wowmax/sdk — i.e. the exact path a real integrator experiences:
 *
 *     WowmaxClient.getQuote()  ->  gateway  ->  Stellar router  ->  response
 *
 * It runs N iterations per case, computes p50/p90/p95/p99 (+ min/max/mean/
 * stddev) over successful calls, and records an error histogram by HTTP status
 * (so transient origin 5xx — e.g. warmup head-of-line blocking — show up as a
 * reliability metric, not silently). Results are written to docs/ as machine-
 * readable JSON and a human-readable Markdown report.
 *
 * Usage:
 *   node bench/bench.mjs [--iterations 200] [--warmup 10] [--concurrency 1]
 *                        [--delay 0] [--base-url https://api-gateway.wowmax.exchange]
 *                        [--out docs]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import os from 'node:os';

// Prefer the published package; fall back to the local build (pre-publish).
let sdk;
try {
  sdk = await import('@wowmax/sdk');
} catch {
  sdk = await import('../dist/index.js');
}
const { WowmaxClient, STELLAR_CHAIN_ID } = sdk;

const flag = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  if (i >= 0 && process.argv[i + 1] !== undefined) return process.argv[i + 1];
  const env = process.env[k.toUpperCase().replace(/-/g, '_')];
  return env !== undefined ? env : d;
};

const ITER = Number(flag('iterations', 200));
const WARMUP = Number(flag('warmup', 10));
const CONCURRENCY = Math.max(1, Number(flag('concurrency', 1)));
const DELAY_MS = Number(flag('delay', 0));
const BASE_URL = String(flag('base-url', 'https://api-gateway.wowmax.exchange'));
const OUT_DIR = String(flag('out', 'docs'));

const USDC = 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const AQUA = 'aqua:GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA';

/** Each case is measured independently end-to-end through the SDK. */
const CASES = [
  { label: 'XLM->USDC 100', chainId: STELLAR_CHAIN_ID, params: { from: 'native', to: USDC, amount: '100' } },
  { label: 'XLM->AQUA 100', chainId: STELLAR_CHAIN_ID, params: { from: 'native', to: AQUA, amount: '100' } },
  { label: 'USDC->XLM 10', chainId: STELLAR_CHAIN_ID, params: { from: USDC, to: 'native', amount: '10' } },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return null;
  const rank = Math.ceil((p / 100) * sortedAsc.length) - 1;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, rank));
  return sortedAsc[idx];
}

function summarize(latencies) {
  const s = [...latencies].sort((a, b) => a - b);
  const n = s.length;
  const sum = s.reduce((a, b) => a + b, 0);
  const mean = n ? sum / n : 0;
  const variance = n ? s.reduce((a, b) => a + (b - mean) ** 2, 0) / n : 0;
  const round = (x) => (x == null ? null : Math.round(x * 100) / 100);
  return {
    n,
    min: round(s[0] ?? null),
    p50: round(percentile(s, 50)),
    p90: round(percentile(s, 90)),
    p95: round(percentile(s, 95)),
    p99: round(percentile(s, 99)),
    max: round(s[n - 1] ?? null),
    mean: round(mean),
    stddev: round(Math.sqrt(variance)),
  };
}

async function runCase({ label, chainId, params }) {
  const client = new WowmaxClient({ baseUrl: BASE_URL, timeoutMs: 30000 });

  // Warmup calls are discarded (prime DNS/TLS/keep-alive + server caches).
  for (let i = 0; i < WARMUP; i++) {
    try {
      await client.getQuote(chainId, params);
    } catch {
      /* ignored during warmup */
    }
  }

  const latencies = [];
  const errors = {};
  let ok = 0;
  let fail = 0;
  let issued = 0;

  const measureOnce = async () => {
    const t0 = performance.now();
    try {
      await client.getQuote(chainId, params);
      latencies.push(performance.now() - t0);
      ok++;
    } catch (e) {
      fail++;
      const status = e && typeof e.status === 'number' ? e.status : null;
      const key = status != null ? `HTTP_${status}` : 'EXCEPTION';
      errors[key] = (errors[key] || 0) + 1;
    }
  };

  const worker = async () => {
    while (issued < ITER) {
      issued++;
      await measureOnce();
      if (DELAY_MS) await sleep(DELAY_MS);
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const total = ok + fail;
  return {
    label,
    chainId,
    params,
    requested: ITER,
    ok,
    fail,
    errorRatePct: total ? Math.round((fail / total) * 10000) / 100 : 0,
    errors,
    latencyMs: summarize(latencies),
    _raw: latencies,
  };
}

function fmt(v) {
  return v == null ? '—' : String(v);
}

function toMarkdown(report) {
  const L = [];
  L.push('# WOWMAX Open Aggregation API — p95 Latency Benchmark');
  L.push('');
  L.push(
    'End-to-end latency measured **through `@wowmax/sdk`** ' +
      '(`WowmaxClient.getQuote` → gateway → Stellar router → response) — the path ' +
      'a real integrator experiences.'
  );
  L.push('');
  L.push('## Environment');
  L.push('');
  L.push(`- Date (UTC): ${report.env.timestamp}`);
  L.push(`- Base URL: ${report.env.baseUrl}`);
  L.push(`- SDK: @wowmax/sdk@${report.env.sdkVersion}`);
  L.push(`- Iterations/case: ${report.config.iterations} (warmup ${report.config.warmup}, discarded)`);
  L.push(`- Concurrency: ${report.config.concurrency}, inter-request delay: ${report.config.delayMs} ms`);
  L.push(`- Client host: ${report.env.node} on ${report.env.platform}/${report.env.arch}`);
  L.push(
    '- Note: latency is client→gateway→router→client from the benchmark host; ' +
      'a geographically distant client sees additional network RTT.'
  );
  L.push('');
  L.push('## Results (latency in ms)');
  L.push('');
  L.push('| Case | n | p50 | p90 | p95 | p99 | min | max | mean | stddev | err % |');
  L.push('|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
  for (const c of report.cases) {
    const m = c.latencyMs;
    L.push(
      `| ${c.label} | ${m.n} | ${fmt(m.p50)} | ${fmt(m.p90)} | ${fmt(m.p95)} | ${fmt(m.p99)} | ` +
        `${fmt(m.min)} | ${fmt(m.max)} | ${fmt(m.mean)} | ${fmt(m.stddev)} | ${c.errorRatePct} |`
    );
  }
  const o = report.overall.latencyMs;
  L.push(
    `| **overall** | ${o.n} | ${fmt(o.p50)} | ${fmt(o.p90)} | **${fmt(o.p95)}** | ${fmt(o.p99)} | ` +
      `${fmt(o.min)} | ${fmt(o.max)} | ${fmt(o.mean)} | ${fmt(o.stddev)} | ${report.overall.errorRatePct} |`
  );
  L.push('');
  const anyErr = report.cases.some((c) => c.fail > 0);
  if (anyErr) {
    L.push('## Errors');
    L.push('');
    for (const c of report.cases) {
      if (c.fail > 0) {
        const hist = Object.entries(c.errors)
          .map(([k, v]) => `${k}×${v}`)
          .join(', ');
        L.push(`- ${c.label}: ${c.fail}/${c.requested} (${hist})`);
      }
    }
    L.push('');
  }
  L.push('## Method');
  L.push('');
  L.push(
    '- Each case runs sequentially (or with the configured concurrency) via the ' +
      'published SDK over HTTP. High-resolution `performance.now()` brackets each ' +
      'call. Percentiles are nearest-rank over successful calls.'
  );
  L.push(
    '- Reproduce: `node bench/bench.mjs --iterations ' +
      report.config.iterations +
      '` from the SDK repo root.'
  );
  L.push('');
  return L.join('\n');
}

async function main() {
  const sdkVersion = '0.1.0';
  console.log(
    `[bench] base=${BASE_URL} iter=${ITER} warmup=${WARMUP} conc=${CONCURRENCY} delay=${DELAY_MS}ms`
  );

  const cases = [];
  for (const c of CASES) {
    process.stdout.write(`[bench] ${c.label} ... `);
    const r = await runCase(c);
    cases.push(r);
    const m = r.latencyMs;
    console.log(
      `ok=${r.ok} fail=${r.fail} p50=${fmt(m.p50)} p95=${fmt(m.p95)} p99=${fmt(m.p99)} max=${fmt(m.max)}`
    );
  }

  const allOk = cases.reduce((a, c) => a + c.ok, 0);
  const allFail = cases.reduce((a, c) => a + c.fail, 0);
  const overallLat = cases.flatMap((c) => c._raw || []);
  const overall = {
    ok: allOk,
    fail: allFail,
    errorRatePct: allOk + allFail ? Math.round((allFail / (allOk + allFail)) * 10000) / 100 : 0,
    latencyMs: summarize(overallLat),
  };

  const report = {
    env: {
      timestamp: new Date().toISOString(),
      baseUrl: BASE_URL,
      sdkVersion,
      node: process.version,
      platform: os.platform(),
      arch: os.arch(),
    },
    config: { iterations: ITER, warmup: WARMUP, concurrency: CONCURRENCY, delayMs: DELAY_MS },
    cases,
    overall,
  };

  mkdirSync(OUT_DIR, { recursive: true });
  const jsonPath = `${OUT_DIR}/p95-benchmark.json`;
  const mdPath = `${OUT_DIR}/P95-BENCHMARK.md`;
  // strip the private _raw before writing JSON
  const clean = JSON.parse(JSON.stringify(report, (k, v) => (k === '_raw' ? undefined : v)));
  writeFileSync(jsonPath, JSON.stringify(clean, null, 2));
  writeFileSync(mdPath, toMarkdown(clean));

  console.log(`\n[bench] overall p95=${fmt(overall.latencyMs.p95)}ms p99=${fmt(overall.latencyMs.p99)}ms err=${overall.errorRatePct}%`);
  console.log(`[bench] wrote ${jsonPath} and ${mdPath}`);
}

main().catch((e) => {
  console.error('[bench] fatal:', e);
  process.exit(1);
});
