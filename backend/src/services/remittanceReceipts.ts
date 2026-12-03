/**
 * Automatic receipts for every remittance step on the Soroban escrow.
 *
 * The contract already emits one event per step. This service reads those
 * events (getEvents with a stored cursor), joins each one with the context TIA
 * sends for it (hashes only: checks done before mark_verified, pesos handed
 * over at cash-out, reason/rationale/evidence of a dispute), and issues a
 * signed receipt once both halves exist, in whichever order they arrive.
 * Only the record hash is anchored; the record stays in TIA's KV.
 *
 *   rsv_verified                         -> tia-verification-v1
 *   rsv_cashed | rsv_settled_rcpt        -> tia-cashout-v1
 *   dispute_resolved_merchant | _refund  -> tia-dispute-decision-v1 (+ rsv_disputed)
 *
 * Off unless REMITTANCE_RECEIPTS=true. Signs with TIA_RECEIPT_SECRET, never a
 * Nirium key. Idempotent per reservation and step.
 */

import { Keypair, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import {
  anchorRecordHash,
  buildDisputeDecisionRecord,
  findDisputeOpening,
  findResolution,
  recordHash,
  resolveNetwork,
  assertMainnetAllowed,
  signRecordHash,
  type DecodedEvent,
  type ReceiptNetwork,
} from "../lib/disputeReceipt.js";
import { buildCashoutRecord, cashoutRecordHash, findCashout, parseMxn, quoteFromBody, type QuoteRef } from "../lib/cashoutReceipt.js";
import { buildVerificationRecord, findVerification, validateChecks, verificationRecordHash } from "../lib/verificationReceipt.js";
import { getKvBackend, type KvBackend } from "./kvStore.js";

export type Step = "verification" | "cashout" | "dispute";
export const STEPS: Step[] = ["verification", "cashout", "dispute"];

const DAY = 86_400;
const CONTEXT_TTL = 30 * DAY;
const EVENT_TTL = 30 * DAY;
const RECEIPT_TTL = 400 * DAY;
const ISSUE_LOCK_MS = 120_000;
const HEX_64 = /^[0-9a-f]{64}$/;
const RESERVATION_ID = /^\d{1,20}$/;

const TAGS: Record<Step, string> = {
  verification: "tia-verification",
  cashout: "tia-cashout",
  dispute: "tia-dispute-decision",
};

/** One contract event as stored between scan and issue. */
export interface StoredEvent {
  tx: string;
  ledger: number;
  event: DecodedEvent;
}

export interface StoredReceipt {
  step: Step;
  reservationId: string;
  record: unknown;
  sha256: string;
  signer: string;
  signature: string;
  cid: string;
  anchoredAt: string;
}

export interface EventSource {
  getEvents(request: rpc.Api.GetEventsRequest): Promise<rpc.Api.GetEventsResponse>;
  getHealth(): Promise<{ oldestLedger: number; latestLedger: number }>;
}

export type Anchor = (hex: string, signer: Keypair, tag: string) => Promise<{ cid: string; anchoredAt: string }>;

export interface Deps {
  kv: KvBackend;
  source: EventSource;
  anchor: Anchor;
  signer: Keypair;
  network: ReceiptNetwork;
  contract: string;
  /** First ledger to read when there is no cursor yet (default: oldest the RPC keeps). */
  startLedger?: number;
  now?: () => Date;
}

export function receiptsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.REMITTANCE_RECEIPTS?.trim() === "true";
}

/** Mainnet anchoring is off unless REMITTANCE_RECEIPTS_ALLOW_MAINNET=true, on top of the network setting. */
export function mainnetAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.REMITTANCE_RECEIPTS_ALLOW_MAINNET?.trim() === "true";
}

/** Full records are public only when TIA decides so (REMITTANCE_RECEIPTS_PUBLIC=true). */
export function recordsPublic(env: Record<string, string | undefined> = process.env): boolean {
  return env.REMITTANCE_RECEIPTS_PUBLIC?.trim() === "true";
}

/** Wire real dependencies from env. Throws with a clear message when something is missing. */
export function depsFromEnv(env: Record<string, string | undefined> = process.env): Deps {
  const net = resolveNetwork(env);
  const contract = env.STELLAR_CONTRACT_ID?.trim();
  if (!contract) throw new Error("STELLAR_CONTRACT_ID is not set");
  const secret = env.TIA_RECEIPT_SECRET?.trim();
  if (!secret) throw new Error("TIA_RECEIPT_SECRET is not set");
  const server = new rpc.Server(net.rpcUrl);
  const start = Number(env.REMITTANCE_RECEIPTS_START_LEDGER);
  return {
    kv: getKvBackend(),
    source: {
      getEvents: (request) => server.getEvents(request),
      getHealth: async () => {
        const h = await server.getHealth();
        return { oldestLedger: h.oldestLedger, latestLedger: h.latestLedger };
      },
    },
    // Reads work on any network; signing and anchoring on mainnet need a second opt-in.
    anchor: async (hex, signer, tag) => {
      assertMainnetAllowed(net, mainnetAllowed(env), "set REMITTANCE_RECEIPTS_ALLOW_MAINNET=true");
      return anchorRecordHash(hex, signer, tag, net.niriumUrl);
    },
    signer: Keypair.fromSecret(secret),
    network: net.network,
    contract,
    startLedger: Number.isInteger(start) && start > 0 ? start : undefined,
  };
}

const rrPrefix = (d: Deps) => `rr:${d.network}:${d.contract}`;
const rrKeys = {
  cursor: (d: Deps) => `${rrPrefix(d)}:cursor`,
  event: (d: Deps, id: string, name: string) => `${rrPrefix(d)}:evt:${id}:${name}`,
  context: (d: Deps, id: string, step: Step) => `${rrPrefix(d)}:ctx:${id}:${step}`,
  receipt: (d: Deps, id: string, step: Step) => `${rrPrefix(d)}:rcpt:${id}:${step}`,
  lock: (d: Deps, id: string, step: Step) => `${rrPrefix(d)}:lock:${id}:${step}`,
  retry: (d: Deps) => `${rrPrefix(d)}:retry`,
};

/** Which stored event slot a contract event fills, if any. */
function slotOf(name: unknown): { slot: string; step: Step } | null {
  switch (name) {
    case "rsv_verified":
      return { slot: "verification", step: "verification" };
    case "rsv_cashed":
    case "rsv_settled_rcpt":
      return { slot: "cashout", step: "cashout" };
    case "dispute_resolved_merchant":
    case "dispute_resolved_refund":
      return { slot: "dispute", step: "dispute" };
    case "rsv_disputed":
      return { slot: "dispute_open", step: "dispute" };
    default:
      return null;
  }
}

export function decodeEventResponse(e: rpc.Api.EventResponse): DecodedEvent {
  return {
    contractId: e.contractId ? e.contractId.contractId() : null,
    topics: e.topic.map((t: xdr.ScVal) => scValToNative(t)),
    data: scValToNative(e.value),
  };
}

// ---------- context ----------

export interface VerificationContext {
  checks: { name: string; evidenceSha256: string }[];
}
export interface CashoutContext {
  quote: QuoteRef;
  mxnDelivered: string;
  proofSha256: string[];
}
export interface DisputeContext {
  reasonSha256: string | null;
  rationaleSha256: string | null;
  evidenceSha256: string[];
}

function hexList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) throw new Error(`${label} must be a list of up to 20 hashes`);
  return value.map((v) => {
    const hex = String(v).toLowerCase();
    if (!HEX_64.test(hex)) throw new Error(`${label} must be 64 hex chars`);
    return hex;
  });
}

function optionalHex(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  return hexList([value], label)[0];
}

/** Validate what TIA sends for one step. Hashes and amounts only, never personal data. */
export function parseContext(step: Step, body: Record<string, unknown>): VerificationContext | CashoutContext | DisputeContext {
  if (step === "verification") return { checks: validateChecks(body.checks) };
  if (step === "cashout") {
    let quote: QuoteRef;
    if (body.quote !== undefined) quote = quoteFromBody(body.quote);
    else if (typeof body.rate === "number" && body.rate > 0) quote = { pair: "USD/MXN", rate: body.rate, quotedAt: null, quoteBodySha256: null };
    else throw new Error("cashout context needs quote (the /v1/quote body) or rate");
    const mxn = String(body.mxnDelivered ?? "");
    parseMxn(mxn);
    return { quote, mxnDelivered: mxn, proofSha256: hexList(body.proofSha256, "proofSha256") };
  }
  return {
    reasonSha256: optionalHex(body.reasonSha256, "reasonSha256"),
    rationaleSha256: optionalHex(body.rationaleSha256, "rationaleSha256"),
    evidenceSha256: hexList(body.evidenceSha256, "evidenceSha256"),
  };
}

/** A context for this reservation and step is already saved and `replace: true` was not sent. */
export class ContextExistsError extends Error {
  constructor(reservationId: string, step: Step) {
    super(`context for reservation ${reservationId} step ${step} is already saved; send replace: true to replace it`);
    this.name = "ContextExistsError";
  }
}

export async function saveContext(d: Deps, reservationId: string, step: Step, body: Record<string, unknown>) {
  if (!RESERVATION_ID.test(reservationId)) throw new Error("reservationId must be the numeric escrow id");
  if (await d.kv.get(rrKeys.receipt(d, reservationId, step))) {
    throw new Error(`a ${step} receipt for reservation ${reservationId} was already issued`);
  }
  const context = parseContext(step, body);
  // Saved context is final: a second send for the same reservation and step is
  // refused unless the backend asks for an explicit replace.
  const key = rrKeys.context(d, reservationId, step);
  if (body.replace !== true && (await d.kv.get(key)) !== null) {
    throw new ContextExistsError(reservationId, step);
  }
  await d.kv.set(key, JSON.stringify(context), CONTEXT_TTL);
  return context;
}

// ---------- scan ----------

export interface ScanResult {
  events: number;
  stored: number;
  issued: StoredReceipt[];
  waiting: { reservationId: string; step: Step }[];
  /** Issue failed (anchor down, bad context); kept and retried by the next scan. */
  failed: { reservationId: string; step: Step; error: string }[];
  cursor: string | null;
}

/** Read new contract events, store the ones that matter and issue what is ready. */
export async function scan(d: Deps, maxPages = 20): Promise<ScanResult> {
  let cursor = await d.kv.get(rrKeys.cursor(d));
  let startLedger = 0;
  if (!cursor) {
    const health = await d.source.getHealth();
    startLedger = Math.max(d.startLedger ?? health.oldestLedger, health.oldestLedger);
  }
  const touched = new Map<string, { reservationId: string; step: Step }>();
  let events = 0;
  let stored = 0;

  for (let page = 0; page < maxPages; page++) {
    const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [d.contract] }];
    const response = cursor
      ? await d.source.getEvents({ filters, cursor, limit: 100 })
      : await d.source.getEvents({ filters, startLedger, limit: 100 });
    for (const e of response.events) {
      events++;
      // Newer RPCs drop this field (they only return events of successful calls); skip only an explicit false.
      if (e.inSuccessfulContractCall === false) continue;
      const decoded = decodeEventResponse(e);
      if (decoded.contractId !== d.contract) continue;
      const slot = slotOf(decoded.topics[0]);
      const id = decoded.topics[1];
      if (!slot || (typeof id !== "bigint" && typeof id !== "number")) continue;
      const reservationId = id.toString();
      const value: StoredEvent = { tx: e.txHash, ledger: e.ledger, event: decoded };
      await d.kv.set(rrKeys.event(d, reservationId, slot.slot), JSON.stringify(toJsonSafe(value)), EVENT_TTL);
      stored++;
      touched.set(`${reservationId}:${slot.step}`, { reservationId, step: slot.step });
    }
    cursor = response.cursor;
    if (cursor) await d.kv.set(rrKeys.cursor(d), cursor, 365 * DAY);
    // Each call scans a bounded ledger window (~10k on public RPC), so a short or
    // empty page does not mean the end: stop only once the cursor reaches the tip.
    const at = cursorLedger(cursor);
    if (response.events.length < 100 && (at === null || at >= response.latestLedger)) break;
  }

  const retry = JSON.parse((await d.kv.get(rrKeys.retry(d))) ?? "[]") as { reservationId: string; step: Step }[];
  for (const item of retry) touched.set(`${item.reservationId}:${item.step}`, item);

  const issued: StoredReceipt[] = [];
  const waiting: { reservationId: string; step: Step }[] = [];
  const failed: { reservationId: string; step: Step; error: string }[] = [];
  for (const { reservationId, step } of touched.values()) {
    try {
      const receipt = await tryIssue(d, reservationId, step);
      if (receipt) issued.push(receipt);
      else if (!(await d.kv.get(rrKeys.receipt(d, reservationId, step)))) waiting.push({ reservationId, step });
    } catch (err) {
      failed.push({ reservationId, step, error: (err as Error).message });
    }
  }
  const again = failed.slice(0, 200).map(({ reservationId, step }) => ({ reservationId, step }));
  await d.kv.set(rrKeys.retry(d), JSON.stringify(again), 30 * DAY);
  return { events, stored, issued, waiting, failed, cursor };
}

/** Ledger encoded in a getEvents cursor ("<toid>-<index>", ledger = toid >> 32). */
export function cursorLedger(cursor: string | null | undefined): number | null {
  const m = /^(\d+)-\d+$/.exec(cursor ?? "");
  return m ? Number(BigInt(m[1]) >> 32n) : null;
}

/** bigint and bytes do not survive JSON (Buffer.toJSON runs before any replacer), so tag them first. */
function toJsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return { $bigint: value.toString() };
  if (value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString("hex") };
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSafe(v)]));
  }
  return value;
}

function revive(_key: string, value: unknown) {
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (typeof v.$bigint === "string") return BigInt(v.$bigint);
    if (typeof v.$bytes === "string") return new Uint8Array(Buffer.from(v.$bytes, "hex"));
  }
  return value;
}

async function readEvent(d: Deps, reservationId: string, slot: string): Promise<StoredEvent | null> {
  const raw = await d.kv.get(rrKeys.event(d, reservationId, slot));
  if (!raw) return null;
  return JSON.parse(raw, revive) as StoredEvent;
}

// ---------- issue ----------

/** Build, sign, anchor and store one receipt if both the event and the context exist. */
export async function tryIssue(d: Deps, reservationId: string, step: Step): Promise<StoredReceipt | null> {
  if (await d.kv.get(rrKeys.receipt(d, reservationId, step))) return null;
  const event = await readEvent(d, reservationId, step);
  const rawContext = await d.kv.get(rrKeys.context(d, reservationId, step));
  if (!event || !rawContext) return null;
  if (!(await d.kv.claimOnce(rrKeys.lock(d, reservationId, step), ISSUE_LOCK_MS))) return null;

  try {
    const issuedAt = (d.now ? d.now() : new Date()).toISOString();
    const context = JSON.parse(rawContext);
    let record: unknown;
    let hex: string;

    if (step === "verification") {
      const r = buildVerificationRecord({
        network: d.network,
        contract: d.contract,
        verifyTx: event.tx,
        verification: findVerification([event.event], d.contract),
        checks: (context as VerificationContext).checks,
        issuedAt,
      });
      record = r;
      hex = verificationRecordHash(r);
    } else if (step === "cashout") {
      const c = context as CashoutContext;
      const r = buildCashoutRecord({
        network: d.network,
        contract: d.contract,
        cashoutTx: event.tx,
        cashout: findCashout([event.event], d.contract),
        quote: c.quote,
        mxnDelivered: c.mxnDelivered,
        proofSha256: c.proofSha256,
        issuedAt,
      });
      record = r;
      hex = cashoutRecordHash(r);
    } else {
      const c = context as DisputeContext;
      const open = await readEvent(d, reservationId, "dispute_open");
      const r = buildDisputeDecisionRecord({
        network: d.network,
        contract: d.contract,
        resolveTx: event.tx,
        resolution: findResolution([event.event], d.contract),
        opening: open
          ? { tx: open.tx, event: findDisputeOpening([open.event], d.contract), reasonSha256: c.reasonSha256 ?? undefined }
          : null,
        rationaleSha256: c.rationaleSha256,
        evidenceSha256: c.evidenceSha256,
        issuedAt,
      });
      record = r;
      hex = recordHash(r);
    }

    const signature = signRecordHash(hex, d.signer);
    const anchor = await d.anchor(hex, d.signer, TAGS[step]);
    const receipt: StoredReceipt = {
      step,
      reservationId,
      record,
      sha256: hex,
      signer: d.signer.publicKey(),
      signature,
      cid: anchor.cid,
      anchoredAt: anchor.anchoredAt,
    };
    await d.kv.set(rrKeys.receipt(d, reservationId, step), JSON.stringify(receipt), RECEIPT_TTL);
    return receipt;
  } finally {
    await d.kv.del(rrKeys.lock(d, reservationId, step));
  }
}

export async function getReceipts(d: Deps, reservationId: string): Promise<StoredReceipt[]> {
  if (!RESERVATION_ID.test(reservationId)) return [];
  const out: StoredReceipt[] = [];
  for (const step of STEPS) {
    const raw = await d.kv.get(rrKeys.receipt(d, reservationId, step));
    if (raw) out.push(JSON.parse(raw) as StoredReceipt);
  }
  return out;
}
