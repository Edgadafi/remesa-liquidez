import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Address, Keypair, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  buildDisputeDecisionRecord,
  canonicalJson,
  decodeContractEvents,
  findDisputeOpening,
  findResolution,
  recordHash,
  resolveNetwork,
  sha256Hex,
  signRecordHash,
  verifyRecordSignature,
} from "./disputeReceipt.js";

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const OTHER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 9));
const MERCHANT = Keypair.random().publicKey();
const SENDER = Keypair.random().publicKey();
const RESOLVE_TX = "a".repeat(64);
const OPEN_TX = "b".repeat(64);
const REASON_DOC = Buffer.from("El comercio no entregó el efectivo. Ticket #12.");

function event(contract: string, name: string, id: bigint, data: xdr.ScVal): xdr.ContractEvent {
  return new xdr.ContractEvent({
    ext: new xdr.ExtensionPoint(0),
    contractId: StrKey.decodeContract(contract) as unknown as xdr.Hash,
    type: xdr.ContractEventType.contract(),
    body: new xdr.ContractEventBody(
      0,
      new xdr.ContractEventV0({
        topics: [nativeToScVal(name, { type: "symbol" }), nativeToScVal(id, { type: "u64" })],
        data,
      }),
    ),
  });
}

const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const addr = (g: string) => Address.fromString(g).toScVal();

const releaseEvent = event(
  CONTRACT,
  "dispute_resolved_merchant",
  3n,
  xdr.ScVal.scvVec([addr(MERCHANT), i128(1_000_000n), i128(2_500n), i128(997_500n)]),
);
const refundEvent = event(CONTRACT, "dispute_resolved_refund", 3n, xdr.ScVal.scvVec([addr(SENDER), i128(1_000_000n)]));
const openEvent = event(
  CONTRACT,
  "rsv_disputed",
  3n,
  xdr.ScVal.scvVec([addr(SENDER), xdr.ScVal.scvBytes(Buffer.from(sha256Hex(REASON_DOC), "hex"))]),
);

describe("dispute decision receipt", () => {
  it("reads a release to the merchant from the contract event", () => {
    const r = findResolution(decodeContractEvents([releaseEvent]), CONTRACT);
    assert.deepEqual(r, {
      reservationId: "3",
      outcome: "release_to_merchant",
      party: MERCHANT,
      amount: "1000000",
      fee: "2500",
      net: "997500",
    });
  });

  it("reads a refund to the sender from the contract event", () => {
    const r = findResolution(decodeContractEvents([refundEvent]), CONTRACT);
    assert.equal(r.outcome, "refund_to_sender");
    assert.equal(r.party, SENDER);
    assert.equal(r.fee, null);
  });

  it("ignores the same event emitted by another contract", () => {
    const foreign = event(OTHER_CONTRACT, "dispute_resolved_refund", 3n, xdr.ScVal.scvVec([addr(SENDER), i128(1n)]));
    assert.throws(() => findResolution(decodeContractEvents([foreign]), CONTRACT), /found 0/);
  });

  it("refuses a transaction with no resolution", () => {
    assert.throws(() => findResolution(decodeContractEvents([openEvent]), CONTRACT), /found 0/);
  });

  it("links the open_dispute reason document when it hashes to the on-chain reason_hash", () => {
    const events = decodeContractEvents([openEvent]);
    const opening = findDisputeOpening(events, CONTRACT);
    const record = buildDisputeDecisionRecord({
      network: "stellar:testnet",
      contract: CONTRACT,
      resolveTx: RESOLVE_TX,
      resolution: findResolution(decodeContractEvents([refundEvent]), CONTRACT),
      opening: { tx: OPEN_TX, event: opening, reasonFile: REASON_DOC },
      rationaleFile: Buffer.from("Se reembolsa: el comercio no respondió en 48 h."),
      evidenceFiles: [Buffer.from("foto-2"), Buffer.from("foto-1")],
      issuedAt: "2026-12-02T00:00:00.000Z",
    });
    assert.equal(record.openDispute?.reasonDocumentMatches, true);
    assert.equal(record.openDispute?.openedBy, SENDER);
    assert.deepEqual(record.evidenceSha256, [sha256Hex("foto-1"), sha256Hex("foto-2")].sort());
  });

  it("refuses a reason document that does not match the on-chain reason_hash", () => {
    const opening = findDisputeOpening(decodeContractEvents([openEvent]), CONTRACT);
    assert.throws(
      () =>
        buildDisputeDecisionRecord({
          network: "stellar:testnet",
      contract: CONTRACT,
          resolveTx: RESOLVE_TX,
          resolution: findResolution(decodeContractEvents([refundEvent]), CONTRACT),
          opening: { tx: OPEN_TX, event: opening, reasonFile: Buffer.from("otro motivo") },
        }),
      /does not hash to the reason_hash/,
    );
  });

  it("refuses an open_dispute for another reservation", () => {
    const otherOpen = event(
      CONTRACT,
      "rsv_disputed",
      4n,
      xdr.ScVal.scvVec([addr(SENDER), xdr.ScVal.scvBytes(Buffer.alloc(32, 1))]),
    );
    const opening = findDisputeOpening(decodeContractEvents([otherOpen]), CONTRACT);
    assert.throws(
      () =>
        buildDisputeDecisionRecord({
          network: "stellar:testnet",
      contract: CONTRACT,
          resolveTx: RESOLVE_TX,
          resolution: findResolution(decodeContractEvents([refundEvent]), CONTRACT),
          opening: { tx: OPEN_TX, event: opening },
        }),
      /reservation 4/,
    );
  });

  it("signs the canonical hash and any change to the record breaks it", () => {
    const signer = Keypair.random();
    const record = buildDisputeDecisionRecord({
      network: "stellar:testnet",
      contract: CONTRACT,
      resolveTx: RESOLVE_TX,
      resolution: findResolution(decodeContractEvents([releaseEvent]), CONTRACT),
      issuedAt: "2026-12-02T00:00:00.000Z",
    });
    const hex = recordHash(record);
    assert.equal(hex, sha256Hex(canonicalJson(record)));
    const signature = signRecordHash(hex, signer);
    assert.equal(verifyRecordSignature(hex, signer.publicKey(), signature), true);

    const edited = { ...record, decision: { ...record.decision, outcome: "refund_to_sender" as const } };
    assert.equal(verifyRecordSignature(recordHash(edited), signer.publicKey(), signature), false);
  });

  it("keeps no file content in the record, only hashes", () => {
    const record = buildDisputeDecisionRecord({
      network: "stellar:testnet",
      contract: CONTRACT,
      resolveTx: RESOLVE_TX,
      resolution: findResolution(decodeContractEvents([refundEvent]), CONTRACT),
      rationaleFile: Buffer.from("nombre: Juan Pérez, tel 5512345678"),
    });
    const json = canonicalJson(record);
    assert.equal(json.includes("Juan"), false);
    assert.equal(json.includes("5512345678"), false);
  });

  it("picks the network from the env and refuses a mismatch", () => {
    assert.equal(resolveNetwork({}).network, "stellar:testnet");
    const main = resolveNetwork({ STELLAR_NETWORK: "pubnet", NIRIUM_NETWORK: "mainnet" });
    assert.equal(main.network, "stellar:pubnet");
    assert.equal(main.niriumUrl, "https://nirium-agent-mainnet.fly.dev");
    assert.equal(resolveNetwork({ NIRIUM_NETWORK: "mainnet" }).rpcUrl, "https://rpc.lightsail.network");
    assert.equal(resolveNetwork({ STELLAR_NETWORK: "testnet", STELLAR_RPC_URL: "http://x" }).rpcUrl, "http://x");
    assert.throws(() => resolveNetwork({ STELLAR_NETWORK: "mainnet", NIRIUM_NETWORK: "testnet" }), /disagree/);
  });
});
