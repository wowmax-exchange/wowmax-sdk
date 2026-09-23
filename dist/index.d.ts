/**
 * @wowmax/sdk — TypeScript client for the WOWMAX Open Aggregation API.
 *
 * A thin, typed, zero-dependency wrapper over the public WOWMAX gateway
 * (https://api-gateway.wowmax.exchange). It exposes the chain-keyed quote,
 * swap, token and price endpoints for every WOWMAX-supported network,
 * including Stellar (synthetic chain id 100000148).
 *
 * Since 0.2.0 the client also covers the cross-chain bridge aggregation API
 * (`/crosschain/v0/bridge/*`): ranked multi-bridge quotes (Near Intents,
 * Allbridge, Axelar, Squid) with composite (bridge + WOWMAX Stellar leg)
 * routes, availability discovery, transfer execution payloads and status.
 *
 * Since 0.3.0: confidential (private) cross-chain swaps through Aurora
 * Intents' private shard — `confidential: true` on the bridge API, the
 * Intents API (`/crosschain/v0/{tokens,quote,status}`) with a
 * `confidentiality` mode, and recipient AML screening. The SDK fails closed:
 * a response that does not confirm confidentiality throws
 * {@link WowmaxConfidentialityError} instead of returning a public route.
 *
 * Non-custodial by construction: `buildSwap` returns an UNSIGNED transaction
 * (EVM calldata, or a Stellar XDR). The SDK never holds keys, never signs and
 * never submits. The caller signs with their own wallet and broadcasts.
 *
 * Runtime: uses the global `fetch` (Node.js >= 18 or any modern browser).
 */
/** Synthetic chain id WOWMAX uses for the Stellar network. */
declare const STELLAR_CHAIN_ID = 100000148;
/** Default public gateway base URL. */
declare const DEFAULT_BASE_URL = "https://api-gateway.wowmax.exchange";
interface WowmaxClientOptions {
    /** Override the gateway base URL. Defaults to {@link DEFAULT_BASE_URL}. */
    baseUrl?: string;
    /**
     * Optional API key. When set it is sent as `X-API-KEY` on every request.
     * Reserved for the gateway's inbound API-key authentication.
     */
    apiKey?: string;
    /** Per-request timeout in milliseconds. Defaults to 15000. */
    timeoutMs?: number;
    /**
     * Custom fetch implementation. Defaults to the global `fetch`. Supply one
     * (e.g. `node-fetch`, `undici`) for runtimes without a global fetch.
     */
    fetch?: typeof fetch;
}
/** A token address in WOWMAX form. EVM: `0x...`. Stellar: `native` or `CODE:ISSUER`. */
type TokenId = string;
interface QuoteParams {
    /** Sell-token id. */
    from: TokenId;
    /** Buy-token id. */
    to: TokenId;
    /**
     * Sell amount in human-readable decimal units as a string — NOT base units.
     * e.g. `'100'` = 100 XLM, `'1.5'` = 1.5 ETH. No wei/stroops conversion.
     */
    amount: string;
    /** Optional account (required only by some chains to price gas / route). */
    account?: string;
    /** Network selector, where a chain exposes one. e.g. `mainnet` | `testnet`. */
    network?: string;
}
interface SwapParams extends QuoteParams {
    /** Account that will sign and send. Required to build a transaction. */
    account: string;
    /** Slippage tolerance in percent (e.g. 0.5 = 0.5%). Defaults server-side. */
    slippage?: number;
}
interface TokenRef {
    address: string;
    decimals: number;
    name: string;
    symbol?: string;
    priceUSD?: number;
    [k: string]: unknown;
}
interface Quote {
    requestId?: string;
    amountIn: string;
    /**
     * Best output amount in BASE UNITS (minor units / stroops / wei) as a string.
     * Note the asymmetry: the request `amount` is human-readable, but `amountOut`
     * is base units. Divide by the buy-token decimals (`to.decimals`) for display,
     * or use {@link fromBaseUnits}.
     */
    amountOut: string;
    from: TokenRef;
    to: TokenRef;
    price?: number;
    priceImpact?: number;
    gasUnitsConsumed?: number;
    gasPrice?: string;
    gasCostUSD?: number;
    routes?: unknown[];
    /** Forward-compatible passthrough for fields not yet typed. */
    [k: string]: unknown;
}
/**
 * An UNSIGNED swap transaction. Shape depends on the chain family:
 *  - EVM chains populate `to` / `data` / `value`.
 *  - Stellar populates `transactionXdr` / `networkPassphrase` / `kind`.
 * The caller signs with their own wallet and broadcasts.
 */
interface SwapTransaction {
    requestId?: string;
    from: string;
    to: string[];
    amountIn: string;
    /** Output amounts in BASE UNITS (stroops / wei). See {@link fromBaseUnits}. */
    amountOut: string[];
    priceImpact?: number;
    /** EVM: target contract address. */
    contract?: string;
    /** EVM: calldata. */
    data?: string;
    /** EVM: native value to send with the call, in base units (wei) as a string. */
    value?: string;
    /** Stellar: base64 XDR of the unsigned transaction envelope. */
    transactionXdr?: string;
    /** Stellar: network passphrase to sign against. */
    networkPassphrase?: string;
    /** Stellar: execution mode of the assembled transaction. */
    kind?: 'classic' | 'soroban';
    /** Forward-compatible passthrough for fields not yet typed. */
    [k: string]: unknown;
}
interface Chain {
    id: number;
    name?: string;
    [k: string]: unknown;
}
interface Token {
    address: string;
    decimals: number;
    symbol?: string;
    name?: string;
    [k: string]: unknown;
}
/** Path prefix of the gateway's cross-chain bridge aggregation API. */
declare const BRIDGE_API_PREFIX = "/crosschain/v0";
/** Operator chain key used by the bridge API (e.g. `stellar`, `bsc`). */
type BridgeChainKey = string;
interface BridgeQuoteRequest {
    fromChain: BridgeChainKey;
    fromToken: string;
    toChain: BridgeChainKey;
    toToken: string;
    /** Human-readable decimal amount of the source token (e.g. `'100'`). */
    amount: string;
    /** Sender address on the source chain (`G...` for Stellar, `0x...` for EVM). */
    sender: string;
    /** Recipient address on the destination chain. */
    recipient: string;
    /** Slippage tolerance in basis points (e.g. `50` = 0.5%). Server default when omitted. */
    slippageBps?: number;
    /**
     * Confidential (private) swap through Aurora Intents' private shard (0.3.0).
     * Served by `near-intents` only — composites are off and pinning another
     * bridge is refused. The SDK refuses `sender === recipient` (that would
     * publish the very link the swap hides) and verifies the server echo; an
     * unconfirmed response throws {@link WowmaxConfidentialityError}.
     */
    confidential?: boolean;
}
/** Options for calls that may carry a confidential request. */
interface ConfidentialCallOptions {
    /** Per-call timeout override, ms. */
    timeoutMs?: number;
    /**
     * Allow `recipient` to equal the origin wallet on a confidential request.
     * Off by default: it defeats the purpose of hiding the origin.
     */
    allowSameAddress?: boolean;
}
interface BridgeQuoteCompatOptions {
    /** Near-only instant first pass (skips composites). */
    fast?: boolean;
    /**
     * When explicitly `false`, the winner's execution payload is bound into the
     * response (still UNSIGNED / non-custodial). Omitted or `true` = dry quote.
     */
    dry?: boolean;
    /** Prefer one bridge when ranking ties. */
    preferBridge?: string;
    /** Restrict the pass to one direct bridge (re-quote the route being signed). */
    onlyBridge?: string;
}
/** One row of the merged ranking: a direct bridge or a composite route. */
interface BridgeRankedRow {
    kind: 'direct' | 'composite';
    bridge: string;
    /** Output amount of the destination token, human-readable decimal string. */
    amountOut: string;
    amountOutUsd: number | null;
    /** Net USD after gas — the ranking axis. `null` = unpriced row. */
    netUsd: number | null;
    etaSeconds: number | null;
    note?: string | null;
    rank?: number | null;
    /** Composite only: description of the WOWMAX Stellar leg. */
    via?: unknown;
    /** Route liquidity depth in USD when the bridge exposes it. */
    maxAmountInUsd?: number | null;
    /** Forward-compatible passthrough for fields not yet typed. */
    [k: string]: unknown;
}
interface BridgeNoQuote {
    bridge: string;
    ok: false;
    /** Why no route/quote (no liquidity, unsupported pair, provider error text). */
    reason: string;
    [k: string]: unknown;
}
interface BridgeQuoteResponse {
    request: BridgeQuoteRequest;
    /** Direct + composite rows merged on one net-USD axis, best first. */
    merged: BridgeRankedRow[];
    winner: BridgeRankedRow | null;
    direct: {
        ranked: unknown[];
        noQuotes: BridgeNoQuote[];
        winner: unknown;
        [k: string]: unknown;
    };
    composites: unknown[];
    [k: string]: unknown;
}
type BridgeTransferState = 'pending' | 'success' | 'failed' | 'refunded';
interface BridgeStatusParams {
    /** Bridge id (`near-intents`, `allbridge`, `axelar`, `squid`). Server defaults to `near-intents`. */
    bridge?: string;
    /** Tracking id: deposit address, source tx hash, or GMP id — as returned by execute. */
    id: string;
    srcTxHash?: string;
    /** Chain symbol some status APIs require (e.g. Allbridge). */
    chainSymbolForStatus?: string;
    /**
     * Deposit memo (Near Intents, Stellar origin). Stellar deposits share one
     * address and are keyed by memo — pass the `depositMemo` you deposited with.
     */
    memo?: string;
}
interface BridgeTransferStatus {
    bridge: string;
    id: string;
    state: BridgeTransferState;
    detail?: string;
    destTxHash?: string;
    refundTxHash?: string;
    elapsedSeconds?: number | null;
    raw?: unknown;
    [k: string]: unknown;
}
/** Body of {@link WowmaxClient.bridgeExecute}. */
interface BridgeExecuteRequest extends Partial<BridgeQuoteRequest> {
    /** Route to execute: `near-intents` (default), `allbridge`, `squid`, ... */
    bridge?: string;
    [k: string]: unknown;
}
/**
 * Confidentiality mode of an Intents swap. `public` = an ordinary swap.
 * `basic` and `advanced` route through Aurora's private shard, hiding the
 * origin wallet and the routing trail; Aurora recommends `basic` today (the
 * two behave identically, `advanced` is where future features will land).
 */
type Confidentiality = 'public' | 'basic' | 'advanced';
/** The private modes of {@link Confidentiality}. */
declare const CONFIDENTIAL_MODES: readonly Confidentiality[];
/** A token on the Intents API (1Click-compatible). */
interface IntentsToken {
    /** Intents asset id, e.g. `nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near`. */
    assetId: string;
    decimals: number;
    /** Chain id on the Intents side, e.g. `eth`, `bsc`, `stellar`. */
    blockchain: string;
    symbol: string;
    price?: number | string;
    contractAddress?: string;
    [k: string]: unknown;
}
interface IntentsQuoteRequest {
    /** Origin asset id (see {@link IntentsToken.assetId}). */
    originAsset: string;
    /** Destination asset id. */
    destinationAsset: string;
    /**
     * Amount in the origin asset's BASE units (integer string) — unlike the
     * bridge API, which takes human-readable amounts. See {@link toBaseUnits}.
     */
    amount: string;
    /** Recipient on the destination chain. */
    recipient: string;
    /** Origin wallet that receives a refund if the swap fails. */
    refundTo: string;
    /** Default `public`. Use `basic` for a private swap. */
    confidentiality?: Confidentiality;
    /** `true` (default) = price only; `false` = commit and mint a deposit address. */
    dry?: boolean;
    /** Slippage in basis points. Default 100 (1%). */
    slippageTolerance?: number;
    /** ISO deadline. Default: now + 20 minutes. */
    deadline?: string;
    swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT' | 'ANY_INPUT';
    depositType?: 'ORIGIN_CHAIN' | 'INTENTS';
    /** Stellar-origin swaps require `MEMO` (payment to the deposit address WITH memo). */
    depositMode?: 'SIMPLE' | 'MEMO';
    /**
     * Default `ORIGIN_CHAIN`: a failed swap refunds to `refundTo` on the origin
     * chain. `INTENTS` parks the refund in an Intents balance instead.
     */
    refundType?: 'ORIGIN_CHAIN' | 'INTENTS';
    recipientType?: 'DESTINATION_CHAIN' | 'INTENTS';
    referral?: string;
    quoteWaitingTimeMs?: number;
    [k: string]: unknown;
}
interface IntentsQuote {
    amountIn: string;
    amountInFormatted: string;
    amountInUsd?: string;
    minAmountIn?: string;
    /** Output in destination BASE units. */
    amountOut: string;
    amountOutFormatted: string;
    amountOutUsd?: string;
    minAmountOut?: string;
    deadline?: string;
    /** Seconds. */
    timeEstimate?: number;
    /** Present on `dry: false`: send the origin asset here. */
    depositAddress?: string;
    /** Present when the origin chain uses MEMO deposits (Stellar): include it. */
    depositMemo?: string;
    [k: string]: unknown;
}
interface IntentsQuoteResponse {
    quote: IntentsQuote;
    /** Upstream echo of the request — `confidentiality` confirms the mode. */
    quoteRequest: Record<string, unknown> & {
        confidentiality?: Confidentiality;
    };
    timestamp?: string;
    signature?: string;
    correlationId?: string;
    [k: string]: unknown;
}
interface IntentsStatusParams {
    depositAddress: string;
    /** Required for MEMO-mode (Stellar-origin) deposits. */
    depositMemo?: string;
}
interface IntentsStatusResponse {
    /** `PENDING_DEPOSIT` | `KNOWN_DEPOSIT_TX` | `PROCESSING` | `SUCCESS` | `INCOMPLETE_DEPOSIT` | `REFUNDED` | `FAILED` */
    status: string;
    updatedAt?: string;
    swapDetails?: unknown;
    quoteResponse?: unknown;
    [k: string]: unknown;
}
/** Verdict of {@link WowmaxClient.screenAddress}. */
type ScreeningVerdict = 'clean' | 'warn' | 'block' | 'unsupported';
interface ScreeningResult {
    /**
     * `block` — sanctioned, frozen by the token issuer, or directly labelled
     * high-risk: do not send. `warn` — lower-confidence label: ask the user.
     * `clean` — nothing found. `unsupported` — address format not screened
     * (e.g. Stellar today). NOTE: screening fails OPEN — if the screening
     * provider is degraded the gateway answers `clean`.
     */
    verdict: ScreeningVerdict;
    reason?: 'sanctioned' | 'frozen' | 'labelled' | string;
    category?: string;
    chain?: string;
    chainsChecked: string[];
    [k: string]: unknown;
}
/**
 * Thrown when a confidential request cannot be honoured privately: the pair
 * would reveal the origin (`same_address`), the call pins a public bridge
 * (`bridge_conflict`), or the server response does not confirm the private
 * mode (`not_confirmed`). The SDK never degrades a private request to public.
 */
declare class WowmaxConfidentialityError extends Error {
    readonly reason: 'same_address' | 'bridge_conflict' | 'not_confirmed';
    readonly response?: unknown;
    constructor(reason: 'same_address' | 'bridge_conflict' | 'not_confirmed', message: string, response?: unknown);
}
/** Error thrown for any non-2xx gateway response. Carries status + body. */
declare class WowmaxApiError extends Error {
    readonly status: number;
    readonly url: string;
    readonly body: unknown;
    constructor(status: number, url: string, body: unknown);
}
declare class WowmaxClient {
    private readonly baseUrl;
    private readonly apiKey?;
    private readonly timeoutMs;
    private readonly fetchImpl;
    constructor(options?: WowmaxClientOptions);
    /** List the chains the gateway supports. */
    getChains(): Promise<Chain[]>;
    /** List tradable tokens on a chain. */
    getTokens(chainId: number): Promise<Token[]>;
    /** Fetch a single token by address/id on a chain. */
    getToken(chainId: number, address: TokenId): Promise<Token>;
    /** Get a price-only quote (no account required for most chains). */
    getQuote(chainId: number, params: QuoteParams): Promise<Quote>;
    /**
     * Build an UNSIGNED swap transaction. The caller must sign and broadcast it
     * with their own wallet/keys — the SDK is non-custodial and never signs.
     */
    buildSwap(chainId: number, params: SwapParams): Promise<SwapTransaction>;
    /** Token USD prices on a chain. */
    getPrices(chainId: number): Promise<Record<string, unknown>>;
    /** Bridge aggregator: operator chain keys each bridge is wired for. */
    bridgeChains(): Promise<Record<string, unknown>>;
    /** Bridge aggregator: token lists per bridge on one chain. */
    bridgeTokens(chain: BridgeChainKey): Promise<Record<string, unknown>>;
    /** Bridge aggregator: available routes for a chain pair (no live amounts). */
    bridgeRoutes(fromChain: BridgeChainKey, toChain: BridgeChainKey): Promise<Record<string, unknown>>;
    /**
     * Ranked cross-chain quotes: every wired bridge quoted in parallel plus
     * composite (bridge + WOWMAX Stellar leg) routes, merged on one net-USD
     * axis. Quote-only — nothing is executed.
     *
     * The fan-out waits for the slowest provider, so this call uses its own
     * 60 s default timeout (override via `opts.timeoutMs`).
     */
    bridgeQuote(req: BridgeQuoteRequest, opts?: ConfidentialCallOptions): Promise<BridgeQuoteResponse>;
    /**
     * 1Click-compatible quote: the same ranking, returned in the QuoteResponse
     * shape the swap UI consumes. See {@link BridgeQuoteCompatOptions}.
     */
    bridgeQuoteCompat(req: BridgeQuoteRequest, options?: BridgeQuoteCompatOptions & ConfidentialCallOptions): Promise<Record<string, unknown>>;
    /**
     * Start a transfer: returns the UNSIGNED execution payload (raw txs, XDR, or
     * deposit instructions) for the chosen route. Non-custodial — the caller
     * signs with their own wallet and broadcasts.
     */
    bridgeExecute(body: BridgeExecuteRequest | Record<string, unknown>, opts?: ConfidentialCallOptions): Promise<Record<string, unknown>>;
    /** Transfer status by tracking id (deposit address / source tx hash / GMP id). */
    bridgeStatus(params: BridgeStatusParams): Promise<BridgeTransferStatus>;
    /** Intents API: every asset the Intents network can swap (all corridors). */
    intentsTokens(): Promise<IntentsToken[]>;
    /**
     * Intents API quote. Pass `confidentiality: 'basic'` for a private swap.
     * `dry: true` (default) prices only; `dry: false` commits the intent and
     * returns `quote.depositAddress` (+ `depositMemo` for Stellar origin) — the
     * user then sends the origin asset there from their own wallet.
     *
     * Private requests are verified: the gateway checks Aurora's echo and the
     * SDK re-checks `quoteRequest.confidentiality`; a mismatch throws
     * {@link WowmaxConfidentialityError}. Amounts are BASE units here.
     */
    intentsQuote(req: IntentsQuoteRequest, opts?: ConfidentialCallOptions): Promise<IntentsQuoteResponse>;
    /** Intents API: status of a committed swap by its deposit address (+ memo). */
    intentsStatus(params: IntentsStatusParams): Promise<IntentsStatusResponse>;
    /**
     * AML-screen a recipient before a (confidential) swap: sanctions, issuer
     * freezes, direct high-risk labels. Recommended before every private swap —
     * a private route makes a bad recipient harder to trace afterwards. See
     * {@link ScreeningResult} for the verdicts; screening fails open.
     */
    screenAddress(address: string): Promise<ScreeningResult>;
    private get;
    private post;
}
/**
 * Convert a base-unit amount (e.g. `Quote.amountOut`, in stroops/wei) to a
 * human-readable decimal string, given the token's decimals.
 *
 * Pure, BigInt-based, no precision loss. Example:
 * `fromBaseUnits('189691892', 7)` -> `'18.9691892'`.
 */
declare function fromBaseUnits(value: string | bigint, decimals: number): string;
/**
 * Convert a human-readable decimal amount to a base-unit integer string —
 * the inverse of {@link fromBaseUnits}. Throws on malformed input and on more
 * fractional digits than `decimals` (no silent rounding).
 * `toBaseUnits('1.5', 6)` -> `'1500000'`.
 */
declare function toBaseUnits(value: string, decimals: number): string;
/** Convenience factory. */
declare function createClient(options?: WowmaxClientOptions): WowmaxClient;

export { BRIDGE_API_PREFIX, type BridgeChainKey, type BridgeExecuteRequest, type BridgeNoQuote, type BridgeQuoteCompatOptions, type BridgeQuoteRequest, type BridgeQuoteResponse, type BridgeRankedRow, type BridgeStatusParams, type BridgeTransferState, type BridgeTransferStatus, CONFIDENTIAL_MODES, type Chain, type ConfidentialCallOptions, type Confidentiality, DEFAULT_BASE_URL, type IntentsQuote, type IntentsQuoteRequest, type IntentsQuoteResponse, type IntentsStatusParams, type IntentsStatusResponse, type IntentsToken, type Quote, type QuoteParams, STELLAR_CHAIN_ID, type ScreeningResult, type ScreeningVerdict, type SwapParams, type SwapTransaction, type Token, type TokenId, type TokenRef, WowmaxApiError, WowmaxClient, type WowmaxClientOptions, WowmaxConfidentialityError, createClient, WowmaxClient as default, fromBaseUnits, toBaseUnits };
