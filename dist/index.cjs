"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  BRIDGE_API_PREFIX: () => BRIDGE_API_PREFIX,
  DEFAULT_BASE_URL: () => DEFAULT_BASE_URL,
  STELLAR_CHAIN_ID: () => STELLAR_CHAIN_ID,
  WowmaxApiError: () => WowmaxApiError,
  WowmaxClient: () => WowmaxClient,
  createClient: () => createClient,
  default: () => index_default,
  fromBaseUnits: () => fromBaseUnits
});
module.exports = __toCommonJS(index_exports);
var STELLAR_CHAIN_ID = 100000148;
var DEFAULT_BASE_URL = "https://api-gateway.wowmax.exchange";
var BRIDGE_API_PREFIX = "/crosschain/v0";
var WowmaxApiError = class extends Error {
  constructor(status, url, body) {
    const detail = typeof body === "string" ? body : body == null ? "" : JSON.stringify(body);
    super(`WOWMAX API ${status} for ${url}${detail ? `: ${detail}` : ""}`);
    this.name = "WowmaxApiError";
    this.status = status;
    this.url = url;
    this.body = body;
  }
};
var WowmaxClient = class {
  constructor(options = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 15e3;
    const f = options.fetch ?? globalThis.fetch;
    if (!f) {
      throw new Error(
        "No fetch implementation found. Use Node.js >= 18, a browser, or pass options.fetch."
      );
    }
    this.fetchImpl = f;
  }
  /** List the chains the gateway supports. */
  getChains() {
    return this.get("/chains");
  }
  /** List tradable tokens on a chain. */
  getTokens(chainId) {
    return this.get(`/chains/${chainId}/tokens`);
  }
  /** Fetch a single token by address/id on a chain. */
  getToken(chainId, address) {
    return this.get(`/chains/${chainId}/tokens/${encodeURIComponent(address)}`);
  }
  /** Get a price-only quote (no account required for most chains). */
  getQuote(chainId, params) {
    return this.get(`/chains/${chainId}/quote`, {
      from: params.from,
      to: params.to,
      amount: params.amount,
      account: params.account,
      network: params.network
    });
  }
  /**
   * Build an UNSIGNED swap transaction. The caller must sign and broadcast it
   * with their own wallet/keys — the SDK is non-custodial and never signs.
   */
  buildSwap(chainId, params) {
    return this.get(`/chains/${chainId}/swap`, {
      from: params.from,
      to: params.to,
      amount: params.amount,
      account: params.account,
      network: params.network,
      slippage: params.slippage
    });
  }
  /** Token USD prices on a chain. */
  getPrices(chainId) {
    return this.get(`/chains/${chainId}/prices`);
  }
  /* ----------------------- Cross-chain bridge API ----------------------- */
  /** Bridge aggregator: operator chain keys each bridge is wired for. */
  bridgeChains() {
    return this.get(`${BRIDGE_API_PREFIX}/bridge/chains`);
  }
  /** Bridge aggregator: token lists per bridge on one chain. */
  bridgeTokens(chain) {
    return this.get(`${BRIDGE_API_PREFIX}/bridge/tokens`, { chain });
  }
  /** Bridge aggregator: available routes for a chain pair (no live amounts). */
  bridgeRoutes(fromChain, toChain) {
    return this.get(`${BRIDGE_API_PREFIX}/bridge/routes`, {
      fromChain,
      toChain
    });
  }
  /**
   * Ranked cross-chain quotes: every wired bridge quoted in parallel plus
   * composite (bridge + WOWMAX Stellar leg) routes, merged on one net-USD
   * axis. Quote-only — nothing is executed.
   *
   * The fan-out waits for the slowest provider, so this call uses its own
   * 60 s default timeout (override via `opts.timeoutMs`).
   */
  bridgeQuote(req, opts) {
    return this.post(
      `${BRIDGE_API_PREFIX}/bridge/quote`,
      req,
      opts?.timeoutMs ?? 6e4
    );
  }
  /**
   * 1Click-compatible quote: the same ranking, returned in the QuoteResponse
   * shape the swap UI consumes. See {@link BridgeQuoteCompatOptions}.
   */
  bridgeQuoteCompat(req, options) {
    const { timeoutMs, ...rest } = options ?? {};
    return this.post(
      `${BRIDGE_API_PREFIX}/bridge/quote-compat`,
      { ...req, ...rest },
      timeoutMs ?? 6e4
    );
  }
  /**
   * Start a transfer: returns the UNSIGNED execution payload (raw txs, XDR, or
   * deposit instructions) for the chosen route. Non-custodial — the caller
   * signs with their own wallet and broadcasts.
   */
  bridgeExecute(body, opts) {
    return this.post(
      `${BRIDGE_API_PREFIX}/bridge/execute`,
      body,
      opts?.timeoutMs ?? 6e4
    );
  }
  /** Transfer status by tracking id (deposit address / source tx hash / GMP id). */
  bridgeStatus(params) {
    return this.get(`${BRIDGE_API_PREFIX}/bridge/status`, {
      bridge: params.bridge,
      id: params.id,
      srcTxHash: params.srcTxHash,
      chainSymbolForStatus: params.chainSymbolForStatus
    });
  }
  async get(path, query) {
    const url = new URL(this.baseUrl + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== void 0 && v !== null) url.searchParams.set(k, String(v));
      }
    }
    const href = url.toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers = { accept: "application/json" };
    if (this.apiKey) headers["X-API-KEY"] = this.apiKey;
    let res;
    try {
      res = await this.fetchImpl(href, { headers, signal: controller.signal });
    } catch (e) {
      clearTimeout(timer);
      const reason = e instanceof Error ? e.message : String(e);
      throw new WowmaxApiError(0, href, `network error: ${reason}`);
    }
    clearTimeout(timer);
    const text = await res.text();
    let body = text;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
      }
    }
    if (!res.ok) throw new WowmaxApiError(res.status, href, body);
    return body;
  }
  async post(path, payload, timeoutMs) {
    const href = this.baseUrl + path;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
    const headers = {
      accept: "application/json",
      "content-type": "application/json"
    };
    if (this.apiKey) headers["X-API-KEY"] = this.apiKey;
    let res;
    try {
      res = await this.fetchImpl(href, {
        method: "POST",
        headers,
        body: JSON.stringify(payload ?? {}),
        signal: controller.signal
      });
    } catch (e) {
      clearTimeout(timer);
      const reason = e instanceof Error ? e.message : String(e);
      throw new WowmaxApiError(0, href, `network error: ${reason}`);
    }
    clearTimeout(timer);
    const text = await res.text();
    let parsed = text;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
      }
    }
    if (!res.ok) throw new WowmaxApiError(res.status, href, parsed);
    return parsed;
  }
};
function fromBaseUnits(value, decimals) {
  const v = typeof value === "bigint" ? value : BigInt(value);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const int = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${int}${frac ? "." + frac : ""}`;
}
function createClient(options) {
  return new WowmaxClient(options);
}
var index_default = WowmaxClient;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BRIDGE_API_PREFIX,
  DEFAULT_BASE_URL,
  STELLAR_CHAIN_ID,
  WowmaxApiError,
  WowmaxClient,
  createClient,
  fromBaseUnits
});
//# sourceMappingURL=index.cjs.map