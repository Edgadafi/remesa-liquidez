/**
 * Cash-out receipt (`validate_cashout` or `settle_with_receipt` on the Soroban escrow).
 *
 * The chain shows that the escrow paid the merchant in USDC (`rsv_cashed` /
 * `rsv_settled_rcpt`). It does not show the part that matters to the family
 * receiving the money: how many pesos were handed over in cash, at what rate,
 * and against which TIA quote. This record binds those facts to the exact
 * cash-out transaction, signed with TIA's receipt key. Only its hash is anchored.
 *
 * `mxnDelivered` is what the merchant reported to TIA; the record says so
 * (`mxnDeliveredSource`). A photo of the ticket can be added as a hash only.
 * No personal data: addresses and amounts already public on-chain, plus hashes.
 */

import { StrKey } from "@stellar/stellar-sdk";
import { canonicalJson, sha256Hex, type DecodedEvent, type ReceiptNetwork } from "./disputeReceipt.js";

const TX_HASH = /^[0-9a-f]{64}$/;
/** USDC SAC on Stellar uses 7 decimals. */
const USDC_DECIMALS = 7n;
const RATE_SCALE = 1_000_000n;

export interface Cashout {
  reservationId: string;
  kind: "validate_cashout" | "settle_with_receipt";
  merchant: string;
  /** Reservation amount in USDC base units (7 decimals). */
  amount: string;
  fee: string;
  net: string;
  /** Only for settle_with_receipt: the TIA receipt hash the contract consumed. */
  receiptHash: string | null;
}

export interface QuoteRef {
  pair: string;
  rate: number;
  quotedAt: string | null;
  /** sha256 of the canonical quote body: the same `bodySha256` TIA puts in its quote audit envelope. */
  quoteBodySha256: string | null;
}

export interface CashoutRecord {
  v: "tia-cashout-v1";
  network: ReceiptNetwork;
  contract: string;
  reservationId: string;
  cashoutTx: string;
  settlement: Cashout;
  usdc: string;
  quote: QuoteRef;
  /** usdc × quoted rate, rounded to centavos. */
  expectedMxn: string;
  mxnDelivered: string;
  mxnDeliveredSource: "merchant-reported-to-tia";
  /** mxnDelivered − expectedMxn. Negative means the receiver got less than quoted. */
  differenceMxn: string;
  proofSha256: string[];
  issuedAt: string;
}

function toText(value: unknown): string {
  if (typeof value === "bigint" || typeof value === "number") return value.toString();
  if (typeof value === "string") return value;
  throw new Error(`unexpected value type ${typeof value}`);
}

/** Find the single cash-out event (`rsv_cashed` or `rsv_settled_rcpt`) emitted by our contract. */
export function findCashout(events: DecodedEvent[], contractId: string): Cashout {
  const hits = events.filter(
    (e) => e.contractId === contractId && (e.topics[0] === "rsv_cashed" || e.topics[0] === "rsv_settled_rcpt"),
  );
  if (hits.length !== 1) {
    throw new Error(`expected 1 rsv_cashed / rsv_settled_rcpt event from ${contractId}, found ${hits.length}`);
  }
  const [event] = hits;
  const data = event.data as unknown[];
  if (!Array.isArray(data)) throw new Error("cash-out event data is not a tuple");
  const reservationId = toText(event.topics[1]);

  if (event.topics[0] === "rsv_cashed") {
    const [merchant, amount, fee, net] = data;
    return {
      reservationId,
      kind: "validate_cashout",
      merchant: toText(merchant),
      amount: toText(amount),
      fee: toText(fee),
      net: toText(net),
      receiptHash: null,
    };
  }
  const [merchant, receipt, amount, fee, net] = data;
  if (!(receipt instanceof Uint8Array) || receipt.length !== 32) throw new Error("receipt_hash is not 32 bytes");
  return {
    reservationId,
    kind: "settle_with_receipt",
    merchant: toText(merchant),
    amount: toText(amount),
    fee: toText(fee),
    net: toText(net),
    receiptHash: Buffer.from(receipt).toString("hex"),
  };
}

/** Base units → decimal string ("10000000" → "1.0000000"). */
export function formatUnits(value: bigint, decimals: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = 10n ** decimals;
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(Number(decimals), "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

/** Pesos as a decimal string ("1850.5") → centavos as bigint. */
export function parseMxn(text: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) throw new Error(`MXN amount must look like 1850 or 1850.50, got "${text}"`);
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
}

/** usdc base units × rate → centavos, rounded half up. Integer math, no floats. */
export function expectedCentavos(amountUnits: bigint, rate: number): bigint {
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("rate must be a positive number");
  const rateMicro = BigInt(Math.round(rate * Number(RATE_SCALE)));
  const denominator = 10n ** USDC_DECIMALS * RATE_SCALE;
  const numerator = amountUnits * rateMicro * 100n;
  return (numerator + denominator / 2n) / denominator;
}

/** Read pair, rate and generatedAt from a saved `/v1/quote` body (or take a rate given by hand). */
export function quoteFromBody(body: unknown): QuoteRef {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("quote file is not a JSON object");
  const q = body as Record<string, unknown>;
  if (q.pair !== "USD/MXN") throw new Error(`quote pair must be USD/MXN, got ${String(q.pair)}`);
  if (typeof q.rate !== "number") throw new Error("quote has no numeric rate");
  if (q.mock === true) throw new Error("this is a /v1/quote/mock body, not a real quote");
  return {
    pair: "USD/MXN",
    rate: q.rate,
    quotedAt: typeof q.generatedAt === "string" ? q.generatedAt : null,
    quoteBodySha256: sha256Hex(canonicalJson(body)),
  };
}

export interface CashoutInput {
  network: ReceiptNetwork;
  contract: string;
  cashoutTx: string;
  cashout: Cashout;
  quote: QuoteRef;
  mxnDelivered: string;
  proofFiles?: Uint8Array[];
  /** Precomputed hashes, used when the photos are not at hand (API context). */
  proofSha256?: string[];
  issuedAt?: string;
}

export function buildCashoutRecord(input: CashoutInput): CashoutRecord {
  if (!StrKey.isValidContract(input.contract)) throw new Error("contract must be a C… address");
  const cashoutTx = input.cashoutTx.toLowerCase();
  if (!TX_HASH.test(cashoutTx)) throw new Error("cashoutTx must be a 64-char hex hash");

  const amount = BigInt(input.cashout.amount);
  const expected = expectedCentavos(amount, input.quote.rate);
  const delivered = parseMxn(input.mxnDelivered);

  return {
    v: "tia-cashout-v1",
    network: input.network,
    contract: input.contract,
    reservationId: input.cashout.reservationId,
    cashoutTx,
    settlement: input.cashout,
    usdc: formatUnits(amount, USDC_DECIMALS),
    quote: input.quote,
    expectedMxn: formatUnits(expected, 2n),
    mxnDelivered: formatUnits(delivered, 2n),
    mxnDeliveredSource: "merchant-reported-to-tia",
    differenceMxn: formatUnits(delivered - expected, 2n),
    proofSha256: [
      ...(input.proofFiles ?? []).map((f) => sha256Hex(f)),
      ...(input.proofSha256 ?? []).map((h) => {
        const hex = String(h).toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("proofSha256 must be 64 hex chars");
        return hex;
      }),
    ].sort(),
    issuedAt: input.issuedAt ?? new Date().toISOString(),
  };
}

export function cashoutRecordHash(record: CashoutRecord): string {
  return sha256Hex(canonicalJson(record));
}
