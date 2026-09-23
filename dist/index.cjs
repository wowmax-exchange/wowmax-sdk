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
  CONFIDENTIAL_MODES: () => CONFIDENTIAL_MODES,
  DEFAULT_BASE_URL: () => DEFAULT_BASE_URL,
  STELLAR_CHAIN_ID: () => STELLAR_CHAIN_ID,
  WowmaxApiError: () => WowmaxApiError,
  WowmaxClient: () => WowmaxClient,
  WowmaxConfidentialityError: () => WowmaxConfidentialityError,
  createClient: () => createClient,
  default: () => index_default,
  fromBaseUnits: () => fromBaseUnits,
  toBaseUnits: () => toBaseUnits
});
module.exports = __toCommonJS(index_exports);
var STELLAR_CHAIN_ID = 100000148;
var DEFAULT_BASE_URL = "https://api-gateway.wowmax.exchange";
var BRIDGE_API_PREFIX = "/crosschain/v0";
var CONFIDENTIAL_MODES = ["basic", "advanced"];
var WowmaxConfidentialityError = class extends Error {
  constructor(reason, message, response) {
    super(message);
    this.name = "WowmaxConfidentialityError";
    this.reason = reason;
    this.response = response;
  }
};
var CONFIDENTIAL_BRIDGE = "near-intents";
function sameAddress(a, b) {
  const x = a.trim();
  const y = b.trim();
  const evm = /^0x[0-9a-fA-F]{40}$/;
  return evm.test(x) && evm.test(y) ? x.toLowerCase() === y.toLowerCase() : x === y;
}
function assertDistinct(origin, recipient, allow) {
  if (allow || typeof origin !== "string" || typeof recipient !== "string") return;
  if (sameAddress(origin, recipient)) {
    throw new WowmaxConfidentialityError(
      "same_address",
      "Confidential swap to the origin wallet itself would reveal the link it hides. Use a different recipient, or pass { allowSameAddress: true } to override."
    );
  }
}
function assertPrivateBridge(bridge) {
  if (bridge === void 0 || bridge === null) return;
  if (String(bridge).toLowerCase() !== CONFIDENTIAL_BRIDGE) {
    throw new WowmaxConfidentialityError(
      "bridge_conflict",
      `Confidential swaps are served by ${CONFIDENTIAL_BRIDGE} only; bridge "${String(bridge)}" settles publicly.`
    );
  }
}
function notConfirmed(what, response) {
  throw new WowmaxConfidentialityError(
    "not_confirmed",
    `The server did not confirm confidentiality for ${what}; the response was discarded instead of being used as a public route.`,
    response
  );
}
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
  async bridgeQuote(req, opts) {
    if (req.confidential) assertDistinct(req.sender, req.recipient, opts?.allowSameAddress);
    const res = await this.post(
      `${BRIDGE_API_PREFIX}/bridge/quote`,
      req,
      opts?.timeoutMs ?? 6e4
    );
    if (req.confidential) {
      const echoed = res?.request?.confidential;
      if (echoed !== true) notConfirmed("bridgeQuote", res);
      const leak = (res.merged ?? []).find(
        (r) => r.kind !== "direct" || String(r.bridge).toLowerCase() !== CONFIDENTIAL_BRIDGE
      );
      if (leak) notConfirmed(`bridgeQuote (public route "${leak.bridge}" in ranking)`, res);
    }
    return res;
  }
  /**
   * 1Click-compatible quote: the same ranking, returned in the QuoteResponse
   * shape the swap UI consumes. See {@link BridgeQuoteCompatOptions}.
   */
  async bridgeQuoteCompat(req, options) {
    const { timeoutMs, allowSameAddress, ...rest } = options ?? {};
    if (req.confidential) {
      assertDistinct(req.sender, req.recipient, allowSameAddress);
      assertPrivateBridge(rest.onlyBridge);
    }
    const res = await this.post(
      `${BRIDGE_API_PREFIX}/bridge/quote-compat`,
      { ...req, ...rest },
      timeoutMs ?? 6e4
    );
    if (req.confidential) {
      const echoed = res?.quoteRequest?.confidential;
      const winner = String(res?._winner?.bridge ?? "");
      if (echoed !== true || winner.toLowerCase() !== CONFIDENTIAL_BRIDGE) {
        notConfirmed("bridgeQuoteCompat", res);
      }
    }
    return res;
  }
  /**
   * Start a transfer: returns the UNSIGNED execution payload (raw txs, XDR, or
   * deposit instructions) for the chosen route. Non-custodial — the caller
   * signs with their own wallet and broadcasts.
   */
  async bridgeExecute(body, opts) {
    const confidential = body.confidential === true;
    if (confidential) {
      assertDistinct(body.sender, body.recipient, opts?.allowSameAddress);
      assertPrivateBridge(body.bridge);
    }
    const res = await this.post(
      `${BRIDGE_API_PREFIX}/bridge/execute`,
      body,
      opts?.timeoutMs ?? 6e4
    );
    if (confidential && res?.confidential !== true) notConfirmed("bridgeExecute", res);
    return res;
  }
  /** Transfer status by tracking id (deposit address / source tx hash / GMP id). */
  bridgeStatus(params) {
    return this.get(`${BRIDGE_API_PREFIX}/bridge/status`, {
      bridge: params.bridge,
      id: params.id,
      srcTxHash: params.srcTxHash,
      chainSymbolForStatus: params.chainSymbolForStatus,
      memo: params.memo
    });
  }
  /* ------------------ Intents API (Aurora, 1Click-compatible) ------------------ */
  /** Intents API: every asset the Intents network can swap (all corridors). */
  intentsTokens() {
    return this.get(`${BRIDGE_API_PREFIX}/tokens`);
  }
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
  async intentsQuote(req, opts) {
    const mode = req.confidentiality ?? "public";
    const isPrivate = CONFIDENTIAL_MODES.includes(mode);
    if (isPrivate) assertDistinct(req.refundTo, req.recipient, opts?.allowSameAddress);
    const given = Object.fromEntries(
      Object.entries(req).filter(([, v]) => v !== void 0)
    );
    const body = {
      dry: true,
      swapType: "EXACT_INPUT",
      slippageTolerance: 100,
      depositType: "ORIGIN_CHAIN",
      refundType: "ORIGIN_CHAIN",
      recipientType: "DESTINATION_CHAIN",
      deadline: new Date(Date.now() + 20 * 60 * 1e3).toISOString(),
      ...given,
      confidentiality: mode
    };
    const res = await this.post(
      `${BRIDGE_API_PREFIX}/quote`,
      body,
      opts?.timeoutMs ?? 3e4
    );
    if (isPrivate && res?.quoteRequest?.confidentiality !== mode) {
      notConfirmed(`intentsQuote (${mode})`, res);
    }
    return res;
  }
  /** Intents API: status of a committed swap by its deposit address (+ memo). */
  intentsStatus(params) {
    return this.get(`${BRIDGE_API_PREFIX}/status`, {
      depositAddress: params.depositAddress,
      depositMemo: params.depositMemo
    });
  }
  /**
   * AML-screen a recipient before a (confidential) swap: sanctions, issuer
   * freezes, direct high-risk labels. Recommended before every private swap —
   * a private route makes a bad recipient harder to trace afterwards. See
   * {@link ScreeningResult} for the verdicts; screening fails open.
   */
  screenAddress(address) {
    return this.post(`${BRIDGE_API_PREFIX}/screen`, { address });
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
function toBaseUnits(value, decimals) {
  const t = value.trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) throw new Error(`toBaseUnits: not a non-negative decimal: "${value}"`);
  const frac = m[2] ?? "";
  if (frac.length > decimals) {
    throw new Error(`toBaseUnits: "${value}" has more than ${decimals} fractional digits`);
  }
  const digits = (m[1] + frac.padEnd(decimals, "0")).replace(/^0+(?=\d)/, "");
  return digits === "" ? "0" : digits;
}
function createClient(options) {
  return new WowmaxClient(options);
}
var index_default = WowmaxClient;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BRIDGE_API_PREFIX,
  CONFIDENTIAL_MODES,
  DEFAULT_BASE_URL,
  STELLAR_CHAIN_ID,
  WowmaxApiError,
  WowmaxClient,
  WowmaxConfidentialityError,
  createClient,
  fromBaseUnits,
  toBaseUnits
});
//# sourceMappingURL=index.cjs.map