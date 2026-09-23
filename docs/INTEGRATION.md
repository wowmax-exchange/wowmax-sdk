# Integrating WOWMAX

A partner-facing guide to routing swaps through WOWMAX — across 20+ EVM chains
and Stellar — using the official TypeScript SDK or the raw REST API.

WOWMAX is **non-custodial**: every integration path returns an **unsigned**
transaction. You sign and broadcast with your own wallet. WOWMAX never sees a
private key, never signs, never submits.

---

## Which path should I use?

| Your stack | Use | Why |
| --- | --- | --- |
| TypeScript / JavaScript (backend, browser, edge) | **`@wowmax/sdk`** | Typed, zero-dependency, one client for EVM **and** Stellar. |
| Python / Rust / Go / anything else | **REST** on `api-gateway.wowmax.exchange` | The SDK is TS-only; the HTTP API is the same engine underneath. |

Both paths hit the same gateway and return the same data. The SDK is just a
typed wrapper that also normalizes a couple of sharp edges (see *Amount format*).

---

## Path A — `@wowmax/sdk` (TypeScript)

### Install

```bash
npm install @wowmax/sdk
```

Requirements: Node.js ≥ 18 (or any modern browser / edge runtime). The SDK uses
the global `fetch` and ships zero runtime dependencies.

### Create a client

```ts
import { WowmaxClient, STELLAR_CHAIN_ID } from '@wowmax/sdk';

const wowmax = new WowmaxClient();
// Defaults to https://api-gateway.wowmax.exchange.
// Override any of: { baseUrl, apiKey, timeoutMs, fetch }.
```

Client options:

| Option | Default | Notes |
| --- | --- | --- |
| `baseUrl` | `https://api-gateway.wowmax.exchange` | Point at a different gateway. |
| `apiKey` | — | Sent as `X-API-KEY` on every request when set. |
| `timeoutMs` | `15000` | Per-request timeout. |
| `fetch` | global `fetch` | Supply `undici`/`node-fetch` for runtimes without one. |

### The whole loop

`quote → build unsigned tx → sign with your wallet → broadcast.`

### 1. Quote

```ts
import { WowmaxClient, STELLAR_CHAIN_ID, fromBaseUnits } from '@wowmax/sdk';

const wowmax = new WowmaxClient();

// 100 XLM -> USDC on Stellar
const quote = await wowmax.getQuote(STELLAR_CHAIN_ID, {
  from: 'native',
  to: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  amount: '100', // human-readable, NOT base units
});

console.log(quote.amountOut);                              // base units, e.g. '189691892'
console.log(fromBaseUnits(quote.amountOut, quote.to.decimals)); // '18.9691892'
console.log(quote.priceImpact);
```

### 2. Build an UNSIGNED swap

`buildSwap` requires `account` (the signer). It returns an unsigned transaction —
the SDK does **not** sign it.

```ts
const tx = await wowmax.buildSwap(STELLAR_CHAIN_ID, {
  from: 'native',
  to: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  amount: '100',
  account: 'G...your-stellar-public-key',
  slippage: 0.5, // percent
});
```

### 3. Sign & broadcast (your wallet)

**Stellar** — sign the XDR and submit to Horizon:

```ts
import { TransactionBuilder, Networks, Keypair, Horizon } from '@stellar/stellar-sdk';

const envelope = TransactionBuilder.fromXDR(tx.transactionXdr!, tx.networkPassphrase!);
envelope.sign(Keypair.fromSecret(process.env.STELLAR_SECRET!));
await new Horizon.Server('https://horizon.stellar.org').submitTransaction(envelope);
```

In a browser, hand `tx.transactionXdr` + `tx.networkPassphrase` to the user's
wallet (Freighter, LOBSTR, a wallet-kit) to sign instead of using a raw secret.

**EVM** — send the calldata with ethers/viem:

```ts
const tx = await wowmax.buildSwap(1, {
  from: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', // native ETH
  to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',   // USDC
  amount: '1',
  account: '0xYourAddress',
  slippage: 0.5,
});

await signer.sendTransaction({ to: tx.contract, data: tx.data, value: tx.value });
```

For ERC-20 sells (non-native `from`), approve the spender (`tx.contract`) for the
sell token before sending the swap. Native sells need no approval.

---

## ⚠️ Amount format — the #1 integration mistake

The request and response use **different units**. This trips up almost everyone:

- **Request `amount` → human-readable string.** `'100'` = 100 XLM, `'1.5'` = 1.5
  ETH. Do **not** pre-convert to wei/stroops.
- **Response `amountOut` → base units** (wei / stroops). Convert for display with
  `fromBaseUnits(value, decimals)`, where `decimals` comes from `quote.to.decimals`.

```ts
const human = fromBaseUnits(quote.amountOut, quote.to.decimals);
```

One more asymmetry to watch in the SDK types:

- On a **`Quote`**, `amountOut` is a **single string**.
- On a **`SwapTransaction`**, `to` and `amountOut` are **arrays** (`string[]`) —
  a route can fan out. Index into them; don't assume scalars.

---

## API reference (SDK)

```ts
new WowmaxClient(options?: WowmaxClientOptions)
```

| Method | Returns | Notes |
| --- | --- | --- |
| `getChains()` | `Chain[]` | Supported chains. |
| `getTokens(chainId)` | `Token[]` | Tradable tokens on a chain. |
| `getToken(chainId, address)` | `Token` | One token. |
| `getQuote(chainId, params)` | `Quote` | `amountOut` in base units. |
| `buildSwap(chainId, params)` | `SwapTransaction` | **Unsigned** tx (EVM calldata or Stellar XDR). |
| `getPrices(chainId)` | `Record<string, unknown>` | Token USD prices. |
| `fromBaseUnits(value, decimals)` | `string` | Base-unit → human decimal. |

`QuoteParams`: `{ from, to, amount, account?, network? }`
`SwapParams`: `QuoteParams & { account (required), slippage? }`

**Token ids (`TokenId`)**

- EVM: contract address `0x...`; native = `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`.
- Stellar: `native` (XLM) or `CODE:ISSUER`.

**`SwapTransaction` shape by chain family**

- EVM: `contract`, `data`, `value` (all base units where numeric).
- Stellar: `transactionXdr`, `networkPassphrase`, `kind` (`'classic' | 'soroban'`).

**Constants**

- `STELLAR_CHAIN_ID` = `100000148`
- `DEFAULT_BASE_URL` = `https://api-gateway.wowmax.exchange`

**Errors** — any non-2xx response throws `WowmaxApiError` carrying
`{ status, url, body }`. Catch it to inspect the gateway's reason:

```ts
import { WowmaxApiError } from '@wowmax/sdk';

try {
  await wowmax.getQuote(1, params);
} catch (e) {
  if (e instanceof WowmaxApiError) {
    console.error(e.status, e.url, e.body);
  } else throw e;
}
```

---

## Path B — REST (any language)

Same engine, no SDK. Base URL `https://api-gateway.wowmax.exchange`.

```
GET /chains/{chainId}/quote?from={id}&to={id}&amount={human}
GET /chains/{chainId}/swap?from={id}&to={id}&amount={human}&account={addr}&slippage={pct}
```

The unit rules are identical: request `amount` is human-readable, response
`amountOut` is base units.

**Python**

```python
import requests

BASE = "https://api-gateway.wowmax.exchange"

quote = requests.get(f"{BASE}/chains/1/quote", params={
    "from": "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    "to":   "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    "amount": "1",
}, timeout=15).json()

swap = requests.get(f"{BASE}/chains/1/swap", params={
    "from": "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    "to":   "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    "amount": "1",
    "account": "0xYourAddress",
    "slippage": "0.5",
}, timeout=15).json()
# EVM: sign & send { swap["contract"], swap["data"], swap["value"] } with web3.py
```

For Stellar over REST, use `chainId = 100000148`; the swap response carries the
XDR + network passphrase to sign.

If the gateway requires an API key for your account, send it as the `X-API-KEY`
header on every request.

---

## Confidential (private) cross-chain swaps

Since `@wowmax/sdk@0.3.0` the cross-chain API offers **confidential swaps**
through Aurora Intents' private shard: the link between the origin wallet and
the destination is not published on-chain. The flow is deposit-based and stays
non-custodial — WOWMAX returns a deposit address, the user sends the funds
from their own wallet.

| Step | SDK | REST |
| --- | --- | --- |
| Screen the recipient | `screenAddress(addr)` | `POST /crosschain/v0/screen` `{ "address": "0x..." }` |
| Price (dry) | `bridgeQuoteCompat({ ..., confidential: true })` or `intentsQuote({ ..., confidentiality: 'basic' })` | `POST /crosschain/v0/bridge/quote-compat` `"confidential": true` · `POST /crosschain/v0/quote` `"confidentiality": "basic"` |
| Commit (deposit address) | same call with `dry: false` | same body with `"dry": false` |
| Track | `bridgeStatus({ bridge: 'near-intents', id, memo })` / `intentsStatus({ depositAddress, depositMemo })` | `GET /crosschain/v0/bridge/status?bridge=near-intents&id=...&memo=...` · `GET /crosschain/v0/status?depositAddress=...&depositMemo=...` |

Rules the API enforces (the SDK checks them too, before sending):

- **Near Intents only.** A confidential request is never answered by Squid,
  Allbridge, Axelar or a composite; pinning one of them is a `400`.
- **`confidential` is a real boolean** on the bridge API — `"true"` (string) is
  a `400`, not a silent public swap. `confidentiality` on the Intents API is
  `public` | `basic` | `advanced`; anything else is a `400`.
- **Echo = proof.** The mode is echoed back (`quoteRequest.confidential`,
  `request.confidential`, execute `confidential`, Intents
  `quoteRequest.confidentiality`). The gateway already verifies Aurora's echo
  and answers `502` on a mismatch; REST clients should still check it.
- **Refunds** of a failed confidential swap go back to the origin wallet
  (`refundType: ORIGIN_CHAIN`).
- **Stellar origin:** deposits share one address and are keyed by the memo —
  send WITH `depositMemo`, and pass it to status.
- Use a recipient **different from the origin wallet**; screening fails open
  and does not yet cover Stellar addresses (`unsupported`).

**Python (REST, Intents API):**

```python
import requests, datetime as dt

BASE = "https://api-gateway.wowmax.exchange/crosschain/v0"
aml = requests.post(f"{BASE}/screen", json={"address": RECIPIENT}, timeout=20).json()
assert aml["verdict"] != "block", aml

q = requests.post(f"{BASE}/quote", json={
    "dry": True, "swapType": "EXACT_INPUT", "slippageTolerance": 100,
    "originAsset": ORIGIN_ASSET_ID, "destinationAsset": DEST_ASSET_ID,
    "amount": "1500000000",                       # BASE units of the origin asset
    "depositType": "ORIGIN_CHAIN",
    "refundType": "ORIGIN_CHAIN", "refundTo": ORIGIN_WALLET,
    "recipientType": "DESTINATION_CHAIN", "recipient": RECIPIENT,
    "deadline": (dt.datetime.utcnow() + dt.timedelta(minutes=20)).isoformat() + "Z",
    "confidentiality": "basic",
}, timeout=30).json()
assert q["quoteRequest"]["confidentiality"] == "basic"   # never trust a missing echo
```

---

## Non-custodial guarantee

`@wowmax/sdk` and the REST API are routing only. They return unsigned
transactions and never see private keys, never sign, never submit. Key custody
and broadcast stay entirely with you and the end user.

---

## Links

- npm: `@wowmax/sdk`
- Repo: https://github.com/wowmax-exchange/wowmax-sdk
- Gateway docs (Swagger): https://api-gateway.wowmax.exchange/docs
- Site: https://wowmax.exchange

MIT © WOWMAX
