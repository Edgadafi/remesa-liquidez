/**
 * Verification receipt (`mark_verified` on the Soroban escrow).
 *
 * The chain records that the verifier flipped `verified = true` (`rsv_verified`).
 * It does not record what was checked before that. This record lists each check
 * by a short name (`id_document`, `phone_otp`, ...) with the sha256 of its
 * evidence, bound to the exact transaction. Never personal data: names are
 * limited to [a-z0-9_-] and the evidence itself stays with TIA.
 */

import { StrKey } from "@stellar/stellar-sdk";
import { canonicalJson, sha256Hex, type DecodedEvent, type ReceiptNetwork } from "./disputeReceipt.js";

const TX_HASH = /^[0-9a-f]{64}$/;
const HEX_64 = /^[0-9a-f]{64}$/;
const CHECK_NAME = /^[a-z0-9_-]{1,40}$/;

export interface Verification {
  reservationId: string;
  verifiedBy: string;
}

export interface VerificationCheck {
  name: string;
  evidenceSha256: string;
}

export interface VerificationRecord {
  v: "tia-verification-v1";
  network: ReceiptNetwork;
  contract: string;
  reservationId: string;
  verifyTx: string;
  verifiedBy: string;
  checks: VerificationCheck[];
  issuedAt: string;
}

export function findVerification(events: DecodedEvent[], contractId: string): Verification {
  const hits = events.filter((e) => e.contractId === contractId && e.topics[0] === "rsv_verified");
  if (hits.length !== 1) throw new Error(`expected 1 rsv_verified event from ${contractId}, found ${hits.length}`);
  const [event] = hits;
  const id = event.topics[1];
  if (typeof id !== "bigint" && typeof id !== "number") throw new Error("rsv_verified has no reservation id");
  if (typeof event.data !== "string") throw new Error("rsv_verified data is not the caller address");
  return { reservationId: id.toString(), verifiedBy: event.data };
}

export function validateChecks(checks: unknown): VerificationCheck[] {
  if (!Array.isArray(checks) || checks.length === 0 || checks.length > 20) {
    throw new Error("checks must be a list of 1 to 20 items");
  }
  return checks
    .map((c) => {
      const item = c as Partial<VerificationCheck>;
      if (typeof item.name !== "string" || !CHECK_NAME.test(item.name)) {
        throw new Error("check name must be 1-40 chars of a-z, 0-9, _ or - (no personal data)");
      }
      const hex = String(item.evidenceSha256 ?? "").toLowerCase();
      if (!HEX_64.test(hex)) throw new Error(`check ${item.name}: evidenceSha256 must be 64 hex chars`);
      return { name: item.name, evidenceSha256: hex };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function buildVerificationRecord(input: {
  network: ReceiptNetwork;
  contract: string;
  verifyTx: string;
  verification: Verification;
  checks: unknown;
  issuedAt?: string;
}): VerificationRecord {
  if (!StrKey.isValidContract(input.contract)) throw new Error("contract must be a C… address");
  const verifyTx = input.verifyTx.toLowerCase();
  if (!TX_HASH.test(verifyTx)) throw new Error("verifyTx must be a 64-char hex hash");
  return {
    v: "tia-verification-v1",
    network: input.network,
    contract: input.contract,
    reservationId: input.verification.reservationId,
    verifyTx,
    verifiedBy: input.verification.verifiedBy,
    checks: validateChecks(input.checks),
    issuedAt: input.issuedAt ?? new Date().toISOString(),
  };
}

export function verificationRecordHash(record: VerificationRecord): string {
  return sha256Hex(canonicalJson(record));
}
