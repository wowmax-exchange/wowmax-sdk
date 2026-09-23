// Offline tests for @wowmax/sdk — run after `npm run build` (`npm test`).
// A mock fetch records every request and answers from a per-test handler, so
// nothing here touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WowmaxClient,
  WowmaxConfidentialityError,
  WowmaxApiError,
  toBaseUnits,
  fromBaseUnits,
  CONFIDENTIAL_MODES,
} from '../dist/index.js';

function mock(handler) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), method: init.method ?? 'GET', body });
    const { status = 200, json } = handler({ url: String(url), body }) ?? {};
    return new Response(JSON.stringify(json ?? {}), { status });
  };
  return { client: new WowmaxClient({ baseUrl: 'https://gw.test', fetch }), calls };
}

const BRIDGE = {
  fromChain: 'eth',
  fromToken: 'USDC',
  toChain: 'bsc',
  toToken: 'USDT',
  amount: '1500',
  sender: '0x7431F9AD0119109e03f8AcF8E9F0271DF0Cd1a56',
  recipient: '0x587b51ADBA8333dbF8BCa2F73f7374F80aC77a43',
};

const expectConf = (reason) => (e) =>
  e instanceof WowmaxConfidentialityError && e.reason === reason;

/* ------------------------------ bridge API ------------------------------ */

test('bridgeQuote: confidential flag is sent and a confirmed echo passes', async () => {
  const { client, calls } = mock(() => ({
    json: {
      request: { confidential: true },
      merged: [{ kind: 'direct', bridge: 'near-intents', amountOut: '1499' }],
      winner: null,
      direct: { ranked: [], noQuotes: [], winner: null },
      composites: [],
    },
  }));
  const r = await client.bridgeQuote({ ...BRIDGE, confidential: true });
  assert.equal(calls[0].url, 'https://gw.test/crosschain/v0/bridge/quote');
  assert.equal(calls[0].body.confidential, true);
  assert.equal(r.merged[0].bridge, 'near-intents');
});

test('bridgeQuote: an old server that ignores the flag is rejected, not used', async () => {
  const { client } = mock(() => ({
    json: {
      request: {},
      merged: [{ kind: 'direct', bridge: 'squid', amountOut: '1500' }],
      direct: { ranked: [], noQuotes: [] },
      composites: [],
    },
  }));
  await assert.rejects(client.bridgeQuote({ ...BRIDGE, confidential: true }), expectConf('not_confirmed'));
});

test('bridgeQuote: a public row in a confirmed ranking is still rejected', async () => {
  const { client } = mock(() => ({
    json: {
      request: { confidential: true },
      merged: [{ kind: 'composite', bridge: 'near-intents+wowmax', amountOut: '1500' }],
      direct: { ranked: [], noQuotes: [] },
      composites: [],
    },
  }));
  await assert.rejects(client.bridgeQuote({ ...BRIDGE, confidential: true }), expectConf('not_confirmed'));
});

test('bridgeQuote: public requests are untouched (no echo required)', async () => {
  const { client } = mock(() => ({
    json: { request: {}, merged: [{ kind: 'direct', bridge: 'squid' }], direct: {}, composites: [] },
  }));
  const r = await client.bridgeQuote(BRIDGE);
  assert.equal(r.merged[0].bridge, 'squid');
});

test('confidential to the origin wallet is refused before any request (EVM case-insensitive)', async () => {
  const { client, calls } = mock(() => ({ json: {} }));
  const self = { ...BRIDGE, recipient: BRIDGE.sender.toLowerCase(), confidential: true };
  await assert.rejects(client.bridgeQuote(self), expectConf('same_address'));
  await assert.rejects(client.bridgeQuoteCompat(self), expectConf('same_address'));
  await assert.rejects(client.bridgeExecute({ ...self, bridge: 'near-intents' }), expectConf('same_address'));
  assert.equal(calls.length, 0);
});

test('allowSameAddress overrides the self-recipient guard', async () => {
  const { client, calls } = mock(() => ({
    json: { quoteRequest: { confidential: true }, _winner: { bridge: 'near-intents' }, quote: {} },
  }));
  await client.bridgeQuoteCompat(
    { ...BRIDGE, recipient: BRIDGE.sender, confidential: true },
    { allowSameAddress: true }
  );
  assert.equal(calls.length, 1);
});

test('bridgeQuoteCompat: pinning a public bridge is refused client-side', async () => {
  const { client, calls } = mock(() => ({ json: {} }));
  await assert.rejects(
    client.bridgeQuoteCompat({ ...BRIDGE, confidential: true }, { onlyBridge: 'squid' }),
    expectConf('bridge_conflict')
  );
  assert.equal(calls.length, 0);
});

test('bridgeQuoteCompat: confirmed near-intents winner passes; options reach the body', async () => {
  const { client, calls } = mock(() => ({
    json: {
      quoteRequest: { confidential: true },
      _winner: { bridge: 'near-intents', kind: 'direct' },
      quote: { depositAddress: '0xdep' },
    },
  }));
  const r = await client.bridgeQuoteCompat({ ...BRIDGE, confidential: true }, { dry: false, timeoutMs: 5000 });
  assert.equal(calls[0].body.dry, false);
  assert.equal(calls[0].body.confidential, true);
  assert.equal('timeoutMs' in calls[0].body, false);
  assert.equal('allowSameAddress' in calls[0].body, false);
  assert.equal(r.quote.depositAddress, '0xdep');
});

test('bridgeQuoteCompat: a non-Near winner is rejected even with an echo', async () => {
  const { client } = mock(() => ({
    json: { quoteRequest: { confidential: true }, _winner: { bridge: 'squid' }, quote: {} },
  }));
  await assert.rejects(client.bridgeQuoteCompat({ ...BRIDGE, confidential: true }), expectConf('not_confirmed'));
});

test('bridgeExecute: public bridge refused; unconfirmed response rejected; confirmed passes', async () => {
  const { client: c1 } = mock(() => ({ json: {} }));
  await assert.rejects(
    c1.bridgeExecute({ ...BRIDGE, bridge: 'allbridge', confidential: true }),
    expectConf('bridge_conflict')
  );
  const { client: c2 } = mock(() => ({ json: { bridge: 'near-intents', model: 'deposit' } }));
  await assert.rejects(
    c2.bridgeExecute({ ...BRIDGE, bridge: 'near-intents', confidential: true }),
    expectConf('not_confirmed')
  );
  const { client: c3 } = mock(() => ({
    json: { bridge: 'near-intents', model: 'deposit', confidential: true, deposit: { address: '0xd' } },
  }));
  const r = await c3.bridgeExecute({ ...BRIDGE, confidential: true });
  assert.equal(r.deposit.address, '0xd');
});

test('bridgeStatus forwards the Stellar deposit memo', async () => {
  const { client, calls } = mock(() => ({ json: { state: 'pending' } }));
  await client.bridgeStatus({ bridge: 'near-intents', id: 'GDEP', memo: '154066085' });
  const u = new URL(calls[0].url);
  assert.equal(u.pathname, '/crosschain/v0/bridge/status');
  assert.equal(u.searchParams.get('memo'), '154066085');
});

/* ------------------------------ Intents API ------------------------------ */

const INTENTS = {
  originAsset: 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near',
  destinationAsset: 'nep245:v2_1.omni.hot.tg:56_2w93GqMcEmQFDru84j3HZZWt557r',
  amount: '1500000000',
  recipient: '0x587b51ADBA8333dbF8BCa2F73f7374F80aC77a43',
  refundTo: '0x7431F9AD0119109e03f8AcF8E9F0271DF0Cd1a56',
};

test('intentsQuote: defaults filled, mode sent, echo verified', async () => {
  const { client, calls } = mock(({ body }) => ({
    json: { quote: { amountOut: '1', amountOutFormatted: '1' }, quoteRequest: { ...body } },
  }));
  const r = await client.intentsQuote({ ...INTENTS, confidentiality: 'basic' });
  const b = calls[0].body;
  assert.equal(calls[0].url, 'https://gw.test/crosschain/v0/quote');
  assert.equal(b.confidentiality, 'basic');
  assert.equal(b.dry, true);
  assert.equal(b.swapType, 'EXACT_INPUT');
  assert.equal(b.refundType, 'ORIGIN_CHAIN');
  assert.equal(b.depositType, 'ORIGIN_CHAIN');
  assert.equal(b.recipientType, 'DESTINATION_CHAIN');
  assert.equal(b.slippageTolerance, 100);
  assert.ok(Date.parse(b.deadline) > Date.now());
  assert.equal(r.quoteRequest.confidentiality, 'basic');
});

test('intentsQuote: explicit undefined does not wipe a default', async () => {
  const { client, calls } = mock(({ body }) => ({ json: { quote: {}, quoteRequest: { ...body } } }));
  await client.intentsQuote({ ...INTENTS, dry: undefined, confidentiality: 'basic' });
  assert.equal(calls[0].body.dry, true);
});

test('intentsQuote: echo mismatch is rejected', async () => {
  const { client } = mock(() => ({ json: { quote: {}, quoteRequest: { confidentiality: 'public' } } }));
  await assert.rejects(
    client.intentsQuote({ ...INTENTS, confidentiality: 'advanced' }),
    expectConf('not_confirmed')
  );
});

test('intentsQuote: public mode needs no echo and allows self-recipient', async () => {
  const { client, calls } = mock(() => ({ json: { quote: {}, quoteRequest: {} } }));
  await client.intentsQuote({ ...INTENTS, recipient: INTENTS.refundTo });
  assert.equal(calls[0].body.confidentiality, 'public');
});

test('intentsQuote: private mode refuses refundTo === recipient', async () => {
  const { client, calls } = mock(() => ({ json: {} }));
  await assert.rejects(
    client.intentsQuote({ ...INTENTS, recipient: INTENTS.refundTo, confidentiality: 'basic' }),
    expectConf('same_address')
  );
  assert.equal(calls.length, 0);
});

test('gateway errors still surface as WowmaxApiError', async () => {
  const { client } = mock(() => ({
    status: 400,
    json: { message: 'Unsupported confidentiality mode "x".' },
  }));
  await assert.rejects(
    client.intentsQuote({ ...INTENTS, confidentiality: 'basic' }),
    (e) => e instanceof WowmaxApiError && e.status === 400
  );
});

test('intentsTokens / intentsStatus / screenAddress hit the right routes', async () => {
  const { client, calls } = mock(({ url }) => {
    if (url.includes('/screen')) return { json: { verdict: 'block', reason: 'sanctioned', chainsChecked: ['ETH'] } };
    if (url.includes('/status')) return { json: { status: 'SUCCESS' } };
    return { json: [{ assetId: 'a', decimals: 6, blockchain: 'eth', symbol: 'USDT' }] };
  });
  const toks = await client.intentsTokens();
  const st = await client.intentsStatus({ depositAddress: 'GDEP', depositMemo: '42' });
  const sc = await client.screenAddress('0x08723392ed15743cc38513c4925f5e6be5c17243');
  assert.equal(new URL(calls[0].url).pathname, '/crosschain/v0/tokens');
  const su = new URL(calls[1].url);
  assert.equal(su.pathname, '/crosschain/v0/status');
  assert.equal(su.searchParams.get('depositAddress'), 'GDEP');
  assert.equal(su.searchParams.get('depositMemo'), '42');
  assert.equal(calls[2].method, 'POST');
  assert.equal(new URL(calls[2].url).pathname, '/crosschain/v0/screen');
  assert.deepEqual(calls[2].body, { address: '0x08723392ed15743cc38513c4925f5e6be5c17243' });
  assert.equal(toks[0].symbol, 'USDT');
  assert.equal(st.status, 'SUCCESS');
  assert.equal(sc.verdict, 'block');
});

/* ------------------------------ units ------------------------------ */

test('toBaseUnits / fromBaseUnits round-trip, and toBaseUnits refuses to round', () => {
  assert.equal(toBaseUnits('1.5', 6), '1500000');
  assert.equal(toBaseUnits('1500', 6), '1500000000');
  assert.equal(toBaseUnits('0.0000001', 7), '1');
  assert.equal(toBaseUnits('0', 18), '0');
  assert.equal(fromBaseUnits(toBaseUnits('18.9691892', 7), 7), '18.9691892');
  assert.throws(() => toBaseUnits('1.1234567', 6));
  assert.throws(() => toBaseUnits('-1', 6));
  assert.throws(() => toBaseUnits('1e3', 6));
  assert.deepEqual([...CONFIDENTIAL_MODES], ['basic', 'advanced']);
});
