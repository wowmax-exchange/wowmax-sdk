# @wowmax/sdk

TypeScript client for the **WOWMAX Open Aggregation API** — non-custodial DEX &
bridge routing across 20+ chains, including **Stellar** (synthetic chain id
`100000148`).

- **Typed** quote / swap / token / price endpoints
- **Cross-chain bridge aggregation** (0.2.0) — ranked quotes across Near
  Intents, Allbridge, Axelar and Squid plus composite (bridge + WOWMAX Stellar
  leg) routes, with execution payloads and transfer status
- **Confidential (private) cross-chain swaps** (0.3.0) — Aurora Intents'
  private shard hides the origin wallet and the routing trail; recipient AML
  screening; the SDK **fails closed** and never downgrades a private request
  to a public route
- **Non-custodial** — `buildSwap` returns an **unsigned** transaction (EVM
  calldata or a Stellar XDR). The SDK never holds keys, signs, or submits.
- **Zero dependencies** — uses the global `fetch` (Node.js ≥ 18 or any modern
  browser). Works in backends, browsers, and edge runtimes.

---

## Quickstart (≈ 5 minutes)

### 1. Install

```bash
npm install @wowmax/sdk
```

### 2. Create a client

```ts
import { WowmaxClient, STELLAR_CHAIN_ID } from '@wowmax/sdk';

const wowmax = new WowmaxClient();
// Defaults to https://api-gateway.wowmax.exchange.
// Pass { baseUrl, apiKey, timeoutMs, fetch } to override.
```

### 3. Get a quote

**Format note (important):** the request `amount` is **human-readable**
(`'100'` = 100 XLM, `'1.5'` = 1.5 ETH), but the response `amountOut` comes back
in **base units** (stroops / wei). Use `fromBaseUnits(amount, decimals)` to
display it — `to.decimals` is on the quote. Token ids on Stellar are `native`
(XLM) or `CODE:ISSUER`.

```ts
import { WowmaxClient, STELLAR_CHAIN_ID, fromBaseUnits } from '@wowmax/sdk';

const wowmax = new WowmaxClient();

// 100 XLM -> USDC on Stellar
const quote = await wowmax.getQuote(STELLAR_CHAIN_ID, {
  from: 'native',
  to: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  amount: '100',
});

console.log('amountOut (base units):', quote.amountOut); // e.g. '189691892'
console.log('amountOut (human):', fromBaseUnits(quote.amountOut, quote.to.decimals)); // '18.9691892'
console.log('price impact:', quote.priceImpact);
```

### 4. Build an UNSIGNED swap

`buildSwap` needs the `account` that will sign and send. The response is an
unsigned transaction — **the SDK does not sign it.**

```ts
const tx = await wowmax.buildSwap(STELLAR_CHAIN_ID, {
  from: 'native',
  to: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  amount: '100',
  account: 'G...your-stellar-public-key',
  slippage: 0.5, // percent
});

// Stellar -> sign this XDR with the user's wallet:
console.log(tx.transactionXdr, tx.networkPassphrase, tx.kind);
```

### 5. Sign & submit with your own wallet

The SDK stops at the unsigned payload. You sign and broadcast — for example:

**Stellar** (with `@stellar/stellar-sdk` + the user's secret, or a wallet kit):

```ts
import { TransactionBuilder, Networks, Keypair, Horizon } from '@stellar/stellar-sdk';

const txEnvelope = TransactionBuilder.fromXDR(tx.transactionXdr!, tx.networkPassphrase!);
txEnvelope.sign(Keypair.fromSecret(process.env.STELLAR_SECRET!));
const horizon = new Horizon.Server('https://horizon.stellar.org');
await horizon.submitTransaction(txEnvelope);
```

**EVM** — `buildSwap` returns `{ contract, data, value }`; sign and send with
`ethers`/`viem`/wallet:

```ts
const quote = await wowmax.getQuote(1, {
  from: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', // native ETH
  to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',   // USDC
  amount: '1', // 1 ETH
});

const tx = await wowmax.buildSwap(1, { ...sameParams, account: '0xYourAddress' });
// signer.sendTransaction({ to: tx.contract, data: tx.data, value: tx.value })
```

That's the whole loop: **quote → build unsigned tx → sign with your wallet →
broadcast.**

---

## Cross-chain bridge API (0.2.0)

The same client covers the gateway's bridge aggregation surface under
`/crosschain/v0/bridge/*`. One call quotes **every wired bridge in parallel**
(Near Intents, Allbridge, Axelar, Squid) and folds in **composite routes**
(a bridge leg + a WOWMAX DEX leg on Stellar), merged on one net-USD axis:

```ts
const q = await wowmax.bridgeQuote({
  fromChain: 'stellar',
  fromToken: 'XLM',
  toChain: 'bsc',
  toToken: 'USDT',
  amount: '100',            // human-readable source amount
  sender: 'G...stellar-sender',
  recipient: '0x...evm-recipient',
});

console.log('winner:', q.winner?.bridge, q.winner?.amountOut, 'netUsd:', q.winner?.netUsd);
for (const row of q.merged) {
  console.log(row.rank, row.kind, row.bridge, row.amountOut, row.etaSeconds, 's');
}
// Bridges that refused also tell you why:
for (const n of q.direct.noQuotes) console.log('no quote:', n.bridge, '-', n.reason);
```

Then execute (the payload comes back **unsigned** — deposit instructions, raw
EVM txs, or a Stellar XDR; you sign and broadcast) and poll the status:

```ts
const st = await wowmax.bridgeStatus({ bridge: 'near-intents', id: depositAddressOrTxHash });
console.log(st.state); // 'pending' | 'success' | 'failed' | 'refunded'
```

Discovery helpers: `bridgeChains()` (which chain keys each bridge wires),
`bridgeTokens(chain)` (token lists per bridge), and
`bridgeRoutes(fromChain, toChain)` (available routes, no live amounts).

**Timeouts:** the quote fan-out waits for the slowest provider, so
`bridgeQuote` / `bridgeQuoteCompat` / `bridgeExecute` default to a 60 s
timeout of their own (override with `{ timeoutMs }`).

---

## Confidential (private) swaps (0.3.0)

A confidential swap runs through **Aurora Intents' private shard**: the link
between the origin wallet and the destination is not published on-chain.
Two ways in — both return deposit instructions, never a signed transaction:

**A. Bridge API** (`eth` / `bsc` / `stellar` chain keys, human-readable
amounts) — add `confidential: true`. Served by `near-intents` only;
composites are off.

```ts
import { WowmaxClient, WowmaxConfidentialityError } from '@wowmax/sdk';

const wowmax = new WowmaxClient();

// 1. Screen the recipient first (sanctions / issuer freezes / direct labels).
const aml = await wowmax.screenAddress('0x...recipient');
if (aml.verdict === 'block') throw new Error(`recipient refused: ${aml.reason}`);

const req = {
  fromChain: 'stellar', fromToken: 'USDC',
  toChain: 'bsc', toToken: 'USDT',
  amount: '250',                 // human-readable
  sender: 'G...origin-wallet',
  recipient: '0x...recipient',   // must differ from the origin wallet
  confidential: true,
};

// 2. Price it (dry) ...
const quote = await wowmax.bridgeQuoteCompat(req);
// 3. ... then commit at Confirm: mints the private deposit address.
const commit = await wowmax.bridgeQuoteCompat(req, { dry: false });
const { depositAddress, depositMemo } = commit.quote as {
  depositAddress: string; depositMemo?: string;
};
// 4. The user sends `amount` of the origin asset to depositAddress from their
//    own wallet — WITH depositMemo on Stellar. Then poll:
const st = await wowmax.bridgeStatus({ bridge: 'near-intents', id: depositAddress, memo: depositMemo });
```

**B. Intents API** (every Intents corridor, **base-unit** amounts, asset ids
from `intentsTokens()`) — set `confidentiality: 'basic'`:

```ts
import { toBaseUnits } from '@wowmax/sdk';

const tokens = await wowmax.intentsTokens();
const usdtEth = tokens.find((t) => t.blockchain === 'eth' && t.symbol === 'USDT')!;
const usdcSol = tokens.find((t) => t.blockchain === 'sol' && t.symbol === 'USDC')!;

const q = await wowmax.intentsQuote({
  originAsset: usdtEth.assetId,
  destinationAsset: usdcSol.assetId,
  amount: toBaseUnits('1000', usdtEth.decimals), // BASE units here
  refundTo: '0x...origin-wallet',
  recipient: '...solana-recipient',
  confidentiality: 'basic',
  dry: false,                                     // commit -> depositAddress
});
// send to q.quote.depositAddress, then:
await wowmax.intentsStatus({ depositAddress: q.quote.depositAddress! });
```

**Fails closed.** The SDK throws `WowmaxConfidentialityError` (never returns
a public route) when:

| `reason` | when |
| --- | --- |
| `same_address` | recipient equals the origin wallet (EVM compared case-insensitively) — that would publish the very link the swap hides. Override with `{ allowSameAddress: true }`. |
| `bridge_conflict` | the call pins a public bridge (`onlyBridge` / `bridge` other than `near-intents`). |
| `not_confirmed` | the response does not confirm the private mode — the echo is missing or a public route slipped into the result. |

Good to know: `basic` and `advanced` currently behave identically (Aurora
recommends `basic`). A failed confidential swap refunds to the origin wallet
(`refundType: 'ORIGIN_CHAIN'`, the default). Stellar-origin deposits need the
memo (`depositMode: 'MEMO'` on the Intents API; the bridge API sets it for
you). Screening fails **open** — a degraded screening provider answers
`clean` — and non-EVM addresses (e.g. Stellar) come back `unsupported`.

---

## API

```ts
new WowmaxClient(options?: {
  baseUrl?: string;     // default https://api-gateway.wowmax.exchange
  apiKey?: string;      // sent as X-API-KEY when set
  timeoutMs?: number;   // default 15000
  fetch?: typeof fetch; // custom fetch for runtimes without a global one
})
```

| Method | Returns |
| --- | --- |
| `getChains()` | supported chains |
| `getTokens(chainId)` | tradable tokens on a chain |
| `getToken(chainId, address)` | a single token |
| `getQuote(chainId, params)` | best-output quote (`amountOut` in base units) |
| `buildSwap(chainId, params)` | **unsigned** transaction (EVM calldata or Stellar XDR) |
| `getPrices(chainId)` | token USD prices |
| `bridgeChains()` | chain keys each bridge is wired for |
| `bridgeTokens(chain)` | token lists per bridge on one chain |
| `bridgeRoutes(fromChain, toChain)` | available routes for a chain pair |
| `bridgeQuote(req, opts?)` | ranked multi-bridge + composite quotes |
| `bridgeQuoteCompat(req, opts?)` | 1Click-compatible winner shape |
| `bridgeExecute(body, opts?)` | **unsigned** transfer payload / deposit instructions |
| `bridgeStatus(params)` | transfer status by tracking id (`memo` for Stellar deposits) |
| `intentsTokens()` | every Intents asset (`assetId`, `blockchain`, `decimals`) |
| `intentsQuote(req, opts?)` | Intents quote; `confidentiality: 'basic'` for private; `dry: false` mints the deposit |
| `intentsStatus({ depositAddress, depositMemo? })` | Intents swap status |
| `screenAddress(address)` | recipient AML verdict: `clean` / `warn` / `block` / `unsupported` |
| `fromBaseUnits(value, decimals)` | base-unit string → human-readable decimal string |
| `toBaseUnits(value, decimals)` | human-readable decimal → base-unit string (throws instead of rounding) |

`params`: `{ from, to, amount, account?, network?, slippage? }`. `account` is
required for `buildSwap`. Non-2xx responses throw `WowmaxApiError` carrying
`{ status, url, body }`. Confidential requests that cannot be honoured
privately throw `WowmaxConfidentialityError` carrying `{ reason, response }`.

### Constants

- `STELLAR_CHAIN_ID` = `100000148`
- `DEFAULT_BASE_URL` = `https://api-gateway.wowmax.exchange`
- `BRIDGE_API_PREFIX` = `/crosschain/v0`
- `CONFIDENTIAL_MODES` = `['basic', 'advanced']`

---

## Non-custodial guarantee

`@wowmax/sdk` is a routing client only. It returns unsigned transactions and
**never** sees private keys, signs, or submits. Key custody and broadcast stay
entirely with the integrator and the end user.

## License

MIT © WOWMAX
