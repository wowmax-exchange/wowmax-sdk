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
export const STELLAR_CHAIN_ID = 100000148;

/** Default public gateway base URL. */
export const DEFAULT_BASE_URL = 'https://api-gateway.wowmax.exchange';

export interface WowmaxClientOptions {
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
export type TokenId = string;

export interface QuoteParams {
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

export interface SwapParams extends QuoteParams {
  /** Account that will sign and send. Required to build a transaction. */
  account: string;
  /** Slippage tolerance in percent (e.g. 0.5 = 0.5%). Defaults server-side. */
  slippage?: number;
}

export interface TokenRef {
  address: string;
  decimals: number;
  name: string;
  symbol?: string;
  priceUSD?: number;
  [k: string]: unknown;
}

export interface Quote {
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
export interface SwapTransaction {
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

export interface Chain {
  id: number;
  name?: string;
  [k: string]: unknown;
}

export interface Token {
  address: string;
  decimals: number;
  symbol?: string;
  name?: string;
  [k: string]: unknown;
}

/** Error thrown for any non-2xx gateway response. Carries status + body. */
export class WowmaxApiError extends Error {
  readonly status: number;
  readonly url: string;
  readonly body: unknown;
  constructor(status: number, url: string, body: unknown) {
    const detail =
      typeof body === 'string' ? body : body == null ? '' : JSON.stringify(body);
    super(`WOWMAX API ${status} for ${url}${detail ? `: ${detail}` : ''}`);
    this.name = 'WowmaxApiError';
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

export class WowmaxClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WowmaxClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 15000;
    const f = options.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (!f) {
      throw new Error(
        'No fetch implementation found. Use Node.js >= 18, a browser, or pass options.fetch.'
      );
    }
    this.fetchImpl = f;
  }

  /** List the chains the gateway supports. */
  getChains(): Promise<Chain[]> {
    return this.get<Chain[]>('/chains');
  }

  /** List tradable tokens on a chain. */
  getTokens(chainId: number): Promise<Token[]> {
    return this.get<Token[]>(`/chains/${chainId}/tokens`);
  }

  /** Fetch a single token by address/id on a chain. */
  getToken(chainId: number, address: TokenId): Promise<Token> {
    return this.get<Token>(`/chains/${chainId}/tokens/${encodeURIComponent(address)}`);
  }

  /** Get a price-only quote (no account required for most chains). */
  getQuote(chainId: number, params: QuoteParams): Promise<Quote> {
    return this.get<Quote>(`/chains/${chainId}/quote`, {
      from: params.from,
      to: params.to,
      amount: params.amount,
      account: params.account,
      network: params.network,
    });
  }

  /**
   * Build an UNSIGNED swap transaction. The caller must sign and broadcast it
   * with their own wallet/keys — the SDK is non-custodial and never signs.
   */
  buildSwap(chainId: number, params: SwapParams): Promise<SwapTransaction> {
    return this.get<SwapTransaction>(`/chains/${chainId}/swap`, {
      from: params.from,
      to: params.to,
      amount: params.amount,
      account: params.account,
      network: params.network,
      slippage: params.slippage,
    });
  }

  /** Token USD prices on a chain. */
  getPrices(chainId: number): Promise<Record<string, unknown>> {
    return this.get<Record<string, unknown>>(`/chains/${chainId}/prices`);
  }

  private async get<T>(
    path: string,
    query?: Record<string, string | number | undefined>
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }
    const href = url.toString();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.apiKey) headers['X-API-KEY'] = this.apiKey;

    let res: Response;
    try {
      res = await this.fetchImpl(href, { headers, signal: controller.signal });
    } catch (e) {
      clearTimeout(timer);
      const reason = e instanceof Error ? e.message : String(e);
      throw new WowmaxApiError(0, href, `network error: ${reason}`);
    }
    clearTimeout(timer);

    const text = await res.text();
    let body: unknown = text;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        // leave as raw text
      }
    }
    if (!res.ok) throw new WowmaxApiError(res.status, href, body);
    return body as T;
  }
}

/**
 * Convert a base-unit amount (e.g. `Quote.amountOut`, in stroops/wei) to a
 * human-readable decimal string, given the token's decimals.
 *
 * Pure, BigInt-based, no precision loss. Example:
 * `fromBaseUnits('189691892', 7)` -> `'18.9691892'`.
 */
export function fromBaseUnits(value: string | bigint, decimals: number): string {
  const v = typeof value === 'bigint' ? value : BigInt(value);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const int = abs / base;
  const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${int}${frac ? '.' + frac : ''}`;
}

/** Convenience factory. */
export function createClient(options?: WowmaxClientOptions): WowmaxClient {
  return new WowmaxClient(options);
}

export default WowmaxClient;
