/**
 * @wowmax/sdk — TypeScript client for the WOWMAX Open Aggregation API.
 *
 * A thin, typed, zero-dependency wrapper over the public WOWMAX gateway
 * (https://api-gateway.wowmax.exchange). It exposes the chain-keyed quote,
 * swap, token and price endpoints for every WOWMAX-supported network,
 * including Stellar (synthetic chain id 100000148).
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
    private get;
}
/**
 * Convert a base-unit amount (e.g. `Quote.amountOut`, in stroops/wei) to a
 * human-readable decimal string, given the token's decimals.
 *
 * Pure, BigInt-based, no precision loss. Example:
 * `fromBaseUnits('189691892', 7)` -> `'18.9691892'`.
 */
declare function fromBaseUnits(value: string | bigint, decimals: number): string;
/** Convenience factory. */
declare function createClient(options?: WowmaxClientOptions): WowmaxClient;

export { type Chain, DEFAULT_BASE_URL, type Quote, type QuoteParams, STELLAR_CHAIN_ID, type SwapParams, type SwapTransaction, type Token, type TokenId, type TokenRef, WowmaxApiError, WowmaxClient, type WowmaxClientOptions, createClient, WowmaxClient as default, fromBaseUnits };
