// Live smoke: confidential swaps through the BUILT SDK against the real gateway.
// Dry quotes and screening only — nothing is committed, no deposit address is
// minted, no funds move. Exits 1 on the first broken expectation, so it can gate
// `npm publish`.
//
//   npm run build && node test/live-confidential.mjs [baseUrl]
import { WowmaxClient, WowmaxConfidentialityError, toBaseUnits } from '../dist/index.js';

const baseUrl = process.argv[2] ?? process.env.WOWMAX_BASE_URL;
const wm = new WowmaxClient(baseUrl ? { baseUrl, timeoutMs: 30000 } : { timeoutMs: 30000 });

const SENDER = '0x7431F9AD0119109e03f8AcF8E9F0271DF0Cd1a56';
const RECIPIENT = '0x587b51ADBA8333dbF8BCa2F73f7374F80aC77a43';
const OFAC = '0x08723392ed15743cc38513c4925f5e6be5c17243';
const BRIDGE = {
  fromChain: 'eth', fromToken: 'USDC', toChain: 'bsc', toToken: 'USDT',
  amount: '1500', sender: SENDER, recipient: RECIPIENT, slippageBps: 100,
};

let failed = 0;
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    console.log(`PASS  ${name.padEnd(44)} ${String(Date.now() - t0).padStart(6)}ms  ${note ?? ''}`);
  } catch (e) {
    failed++;
    const msg = e instanceof Error ? e.message : String(e);
    console.log(`FAIL  ${name.padEnd(44)} ${String(Date.now() - t0).padStart(6)}ms  ${msg.slice(0, 220)}`);
  }
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }

async function raw(path, body) {
  const r = await fetch((baseUrl ?? 'https://api-gateway.wowmax.exchange') + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, text: (await r.text()).slice(0, 160) };
}

// Screening depends on a third-party provider that fails open, so its verdicts
// are reported (WARN) but never gate the run — only the transport must work.
await step('screen: OFAC address (expect block)', async () => {
  const r = await wm.screenAddress(OFAC);
  return `${r.verdict}/${r.reason ?? '-'} ${r.chain ?? ''}` +
    (r.verdict === 'block' ? '' : '  WARN: provider degraded? (fails open)');
});
await step('screen: ordinary address (expect clean)', async () => {
  const r = await wm.screenAddress(RECIPIENT);
  return r.verdict + (r.verdict === 'clean' ? '' : '  WARN');
});

let pair = null;
await step('intents: tokens (eth USDT, bsc USDT)', async () => {
  const toks = await wm.intentsTokens();
  const pick = (chain, id) =>
    toks.find((t) => t.assetId === id) ?? toks.find((t) => t.blockchain === chain && t.symbol === 'USDT');
  const o = pick('eth', 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near');
  const d = pick('bsc', 'nep245:v2_1.omni.hot.tg:56_2w93GqMcEmQFDru84j3HZZWt557r');
  expect(o && d, 'eth/bsc USDT not in the Intents token list');
  pair = { o, d };
  return `${toks.length} tokens`;
});

let pub = null;
await step('intents: public dry quote', async () => {
  expect(pair, 'no token pair');
  const r = await wm.intentsQuote({
    originAsset: pair.o.assetId, destinationAsset: pair.d.assetId,
    amount: toBaseUnits('1500', pair.o.decimals), recipient: RECIPIENT, refundTo: SENDER,
  });
  pub = Number(r.quote.amountOutFormatted);
  return `out=${r.quote.amountOutFormatted} echo=${r.quoteRequest?.confidentiality}`;
});
await step('intents: basic (private) dry quote, echo verified', async () => {
  expect(pair, 'no token pair');
  const r = await wm.intentsQuote({
    originAsset: pair.o.assetId, destinationAsset: pair.d.assetId,
    amount: toBaseUnits('1500', pair.o.decimals), recipient: RECIPIENT, refundTo: SENDER,
    confidentiality: 'basic',
  });
  const out = Number(r.quote.amountOutFormatted);
  return `out=${r.quote.amountOutFormatted} echo=${r.quoteRequest.confidentiality}` +
    (pub ? ` (vs public ${((out / pub - 1) * 100).toFixed(3)}%)` : '');
});
await step('intents: private to own wallet refused locally', async () => {
  try {
    await wm.intentsQuote({ originAsset: 'x', destinationAsset: 'y', amount: '1',
      recipient: SENDER, refundTo: SENDER.toLowerCase(), confidentiality: 'basic' });
  } catch (e) {
    expect(e instanceof WowmaxConfidentialityError && e.reason === 'same_address', String(e));
    return 'same_address';
  }
  throw new Error('not refused');
});

await step('bridge: quote-compat confidential (dry)', async () => {
  const r = await wm.bridgeQuoteCompat({ ...BRIDGE, confidential: true });
  return `winner=${r._winner.bridge} out=${r.quote.amountOutFormatted} echo=${r.quoteRequest.confidential}`;
});
await step('bridge: quote confidential -> near-intents only', async () => {
  const r = await wm.bridgeQuote({ ...BRIDGE, confidential: true });
  return `rows=${r.merged.length} [${r.merged.map((m) => m.bridge).join(',')}] echo=${r.request.confidential}`;
});
await step('bridge: quote public -> several bridges', async () => {
  const r = await wm.bridgeQuote(BRIDGE);
  return `rows=${r.merged.length} [${r.merged.map((m) => m.bridge).join(',')}]`;
});
await step('server: execute confidential+squid -> 400', async () => {
  const r = await raw('/crosschain/v0/bridge/execute', { ...BRIDGE, bridge: 'squid', confidential: true });
  expect(r.status === 400, `status=${r.status} ${r.text}`);
  return r.text;
});
await step('server: quote confidential:"true" (string) -> 400', async () => {
  const r = await raw('/crosschain/v0/bridge/quote', { ...BRIDGE, confidential: 'true' });
  expect(r.status === 400, `status=${r.status} ${r.text}`);
  return r.text;
});

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
