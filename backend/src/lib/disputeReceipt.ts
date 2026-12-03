/**
 * Decision receipt for a resolved dispute (`resolve_dispute` on the Soroban escrow).
 *
 * The chain already shows where the money went (the `dispute_resolved_*` event).
 * What it does not keep is why: the written rationale for the decision, the
 * evidence that was reviewed, and the document behind the `reason_hash` passed
 * to `open_dispute`. This module builds a record that binds those hashes to the
 * exact transactions, signs it with TIA's receipt key and anchors only the hash
 * in Nirium Audit Trail (testnet or mainnet node, matching the escrow's network).
 * Files are hashed locally and never uploaded.
 *
 * No personal data goes in the record: only addresses and amounts that are
 * already public on-chain, plus sha256 hashes.
 */

import { createHash } from "node:crypto";
import { Keypair, StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Agent } from "nirium";

const STATEMENT_PREFIX = "nirium-audit-v1:";
const HEX_64 = /^[0-9a-f]{64}$/;
const TX_HASH = /^[0-9a-f]{64}$/;

export type DisputeOutcome = "release_to_merchant" | "refund_to_sender";
export type ReceiptNetwork = "stellar:testnet" | "stellar:pubnet";

export interface NetworkConfig {
  network: ReceiptNetwork;
  rpcUrl: string;
  niriumUrl: string;
}

/**
 * Network from STELLAR_NETWORK / NIRIUM_NETWORK (testnet by default). Refuses when
 * the two disagree, the same rule TIA's quote audit trail uses, so a mainnet
 * cash-out is never anchored on the testnet node or the other way round.
 */
export function resolveNetwork(env: Record<string, string | undefined> = process.env): NetworkConfig {
  const read = (v?: string) => {
    const t = v?.trim().toLowerCase();
    if (!t) return null;
    return t === "mainnet" || t === "pubnet" ? "stellar:pubnet" : "stellar:testnet";
  };
  const stellar = read(env.STELLAR_NETWORK);
  const nirium = read(env.NIRIUM_NETWORK);
  if (stellar && nirium && stellar !== nirium) {
    throw new Error(`STELLAR_NETWORK and NIRIUM_NETWORK disagree (${stellar} vs ${nirium})`);
  }
  const network: ReceiptNetwork = stellar ?? nirium ?? "stellar:testnet";
  const mainnet = network === "stellar:pubnet";
  return {
    network,
    rpcUrl: env.STELLAR_RPC_URL?.trim() || (mainnet ? "https://rpc.lightsail.network" : "https://soroban-testnet.stellar.org"),
    niriumUrl: mainnet ? "https://nirium-agent-mainnet.fly.dev" : "https://nirium-agent.fly.dev",
  };
}

/**
 * Mainnet signing and anchoring need a second, explicit opt-in on top of the
 * network setting: `--confirm-mainnet` in the scripts, and
 * REMITTANCE_RECEIPTS_ALLOW_MAINNET=true in the API. This is the hash-only
 * Nirium Audit Trail HTTP API, not the escrow's register_receipt, which stays
 * testnet only.
 */
export function assertMainnetAllowed(net: NetworkConfig, allowed: boolean, how: string): void {
  if (net.network === "stellar:pubnet" && !allowed) {
    throw new Error(`refusing to sign or anchor on mainnet: ${how}`);
  }
}

export interface DecodedEvent {
  contractId: string | null;
  topics: unknown[];
  data: unknown;
}

export interface Resolution {
  reservationId: string;
  outcome: DisputeOutcome;
  /** Merchant (release) or sender (refund), as emitted by the contract. */
  party: string;
  /** Reservation amount, in the token's base units. */
  amount: string;
  fee: string | null;
  net: string | null;
}

export interface DisputeOpening {
  reservationId: string;
  openedBy: string;
  reasonSha256: string;
}

export interface DisputeDecisionRecord {
  v: "tia-dispute-decision-v1";
  network: ReceiptNetwork;
  contract: string;
  reservationId: string;
  resolveTx: string;
  decision: Resolution;
  openDispute: {
    tx: string;
    openedBy: string;
    reasonSha256: string;
    /** True when the reason file given to the script hashes to the on-chain reason_hash. */
    reasonDocumentMatches: boolean;
  } | null;
  /** sha256 of the written rationale for the decision, kept by TIA. */
  rationaleSha256: string | null;
  /** sha256 of each evidence file that was reviewed, sorted. */
  evidenceSha256: string[];
  issuedAt: string;
}

function toText(value: unknown): string {
  if (typeof value === "bigint" || typeof value === "number") return value.toString();
  if (typeof value === "string") return value;
  throw new Error(`unexpected value type ${typeof value}`);
}

/** Decode raw contract events (from getTransaction) into plain JS values. */
export function decodeContractEvents(events: xdr.ContractEvent[]): DecodedEvent[] {
  return events.map((event) => {
    const raw = event.contractId();
    const contractId = raw ? StrKey.encodeContract(Buffer.from(raw as unknown as Uint8Array)) : null;
    const body = event.body().v0();
    return {
      contractId,
      topics: body.topics().map((topic) => scValToNative(topic)),
      data: scValToNative(body.data()),
    };
  });
}

function fromContract(events: DecodedEvent[], contractId: string): DecodedEvent[] {
  return events.filter((event) => event.contractId === contractId);
}

/** Find the single `dispute_resolved_*` event emitted by our contract. */
export function findResolution(events: DecodedEvent[], contractId: string): Resolution {
  const hits = fromContract(events, contractId).filter(
    (event) => event.topics[0] === "dispute_resolved_merchant" || event.topics[0] === "dispute_resolved_refund",
  );
  if (hits.length !== 1) {
    throw new Error(`expected 1 dispute_resolved_* event from ${contractId}, found ${hits.length}`);
  }
  const [event] = hits;
  const reservationId = toText(event.topics[1]);
  const data = event.data as unknown[];
  if (!Array.isArray(data)) throw new Error("dispute_resolved_* data is not a tuple");

  if (event.topics[0] === "dispute_resolved_merchant") {
    const [merchant, amount, fee, net] = data;
    return {
      reservationId,
      outcome: "release_to_merchant",
      party: toText(merchant),
      amount: toText(amount),
      fee: toText(fee),
      net: toText(net),
    };
  }
  const [sender, amount] = data;
  return {
    reservationId,
    outcome: "refund_to_sender",
    party: toText(sender),
    amount: toText(amount),
    fee: null,
    net: null,
  };
}

/** Find the single `rsv_disputed` event emitted by our contract. */
export function findDisputeOpening(events: DecodedEvent[], contractId: string): DisputeOpening {
  const hits = fromContract(events, contractId).filter((event) => event.topics[0] === "rsv_disputed");
  if (hits.length !== 1) {
    throw new Error(`expected 1 rsv_disputed event from ${contractId}, found ${hits.length}`);
  }
  const [event] = hits;
  const data = event.data as unknown[];
  if (!Array.isArray(data) || data.length !== 2) throw new Error("rsv_disputed data is not (caller, reason_hash)");
  const [caller, reason] = data;
  if (!(reason instanceof Uint8Array) || reason.length !== 32) throw new Error("reason_hash is not 32 bytes");
  return {
    reservationId: toText(event.topics[1]),
    openedBy: toText(caller),
    reasonSha256: Buffer.from(reason).toString("hex"),
  };
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) sorted[key] = sortValue(source[key]);
    return sorted;
  }
  return value;
}

/** Canonical JSON (sorted keys, no whitespace), the same rule as the quote receipts. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

export interface BuildInput {
  network: ReceiptNetwork;
  contract: string;
  resolveTx: string;
  resolution: Resolution;
  /** reasonFile (bytes) or reasonSha256 (hex, when the file stays elsewhere). */
  opening?: { tx: string; event: DisputeOpening; reasonFile?: Uint8Array; reasonSha256?: string } | null;
  rationaleFile?: Uint8Array | null;
  /** Precomputed hash, used when the rationale file is not at hand (API context). */
  rationaleSha256?: string | null;
  evidenceFiles?: Uint8Array[];
  evidenceSha256?: string[];
  issuedAt?: string;
}

function hexList(values: string[] | undefined, label: string): string[] {
  return (values ?? []).map((v) => {
    const hex = String(v).toLowerCase();
    if (!HEX_64.test(hex)) throw new Error(`${label} must be 64 hex chars`);
    return hex;
  });
}

export function buildDisputeDecisionRecord(input: BuildInput): DisputeDecisionRecord {
  if (!StrKey.isValidContract(input.contract)) throw new Error("contract must be a C… address");
  const resolveTx = input.resolveTx.toLowerCase();
  if (!TX_HASH.test(resolveTx)) throw new Error("resolveTx must be a 64-char hex hash");

  let openDispute: DisputeDecisionRecord["openDispute"] = null;
  if (input.opening) {
    const { tx, event, reasonFile, reasonSha256 } = input.opening;
    const openTx = tx.toLowerCase();
    if (!TX_HASH.test(openTx)) throw new Error("open dispute tx must be a 64-char hex hash");
    if (event.reservationId !== input.resolution.reservationId) {
      throw new Error(
        `open_dispute is for reservation ${event.reservationId}, resolve_dispute for ${input.resolution.reservationId}`,
      );
    }
    const given = reasonFile ? sha256Hex(reasonFile) : reasonSha256 ? hexList([reasonSha256], "reasonSha256")[0] : null;
    const matches = given !== null && given === event.reasonSha256;
    if (given !== null && !matches) {
      throw new Error("the reason file does not hash to the reason_hash stored by open_dispute");
    }
    openDispute = {
      tx: openTx,
      openedBy: event.openedBy,
      reasonSha256: event.reasonSha256,
      reasonDocumentMatches: matches,
    };
  }

  return {
    v: "tia-dispute-decision-v1",
    network: input.network,
    contract: input.contract,
    reservationId: input.resolution.reservationId,
    resolveTx,
    decision: input.resolution,
    openDispute,
    rationaleSha256: input.rationaleFile
      ? sha256Hex(input.rationaleFile)
      : input.rationaleSha256
        ? hexList([input.rationaleSha256], "rationaleSha256")[0]
        : null,
    evidenceSha256: [
      ...(input.evidenceFiles ?? []).map((file) => sha256Hex(file)),
      ...hexList(input.evidenceSha256, "evidenceSha256"),
    ].sort(),
    issuedAt: input.issuedAt ?? new Date().toISOString(),
  };
}

export function recordHash(record: DisputeDecisionRecord): string {
  return sha256Hex(canonicalJson(record));
}

/** ed25519 over utf8 `nirium-audit-v1:<hex>`, the scheme TIA's quote receipts already use. */
export function signRecordHash(hex: string, signer: Keypair): string {
  if (!HEX_64.test(hex)) throw new Error("hash must be 64 lowercase hex chars");
  return Buffer.from(signer.sign(Buffer.from(`${STATEMENT_PREFIX}${hex}`, "utf8"))).toString("base64");
}

export function verifyRecordSignature(hex: string, publicKey: string, signature: string): boolean {
  return Keypair.fromPublicKey(publicKey).verify(
    Buffer.from(`${STATEMENT_PREFIX}${hex}`, "utf8"),
    Buffer.from(signature, "base64"),
  );
}

/** Anchor only the hash (no record body) on the Nirium node for the record's network. */
export async function anchorRecordHash(
  hex: string,
  signer: Keypair,
  tag: string,
  baseUrl: string,
): Promise<{ cid: string; anchoredAt: string }> {
  const agent = new Agent({ apiKey: process.env.NIRIUM_API_KEY || "demo", baseUrl });
  const anchor = await agent.anchorAuditRecord({
    hash: `sha-256:${hex}`,
    tag,
    agent: { key: signer.publicKey(), signature: signRecordHash(hex, signer), id: "tia-api" },
  });
  return { cid: anchor.cid, anchoredAt: anchor.anchoredAt };
}

export function anchorDecision(hex: string, signer: Keypair, baseUrl: string) {
  return anchorRecordHash(hex, signer, "tia-dispute-decision", baseUrl);
}
