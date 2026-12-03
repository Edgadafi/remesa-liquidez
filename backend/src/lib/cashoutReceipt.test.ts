import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Address, Keypair, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { canonicalJson, decodeContractEvents, sha256Hex, signRecordHash, verifyRecordSignature } from "./disputeReceipt.js";
import {
  buildCashoutRecord,
  cashoutRecordHash,
  expectedCentavos,
  findCashout,
  formatUnits,
  parseMxn,
  quoteFromBody,
} from "./cashoutReceipt.js";

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const OTHER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 9));
const MERCHANT = Keypair.random().publicKey();
const TX = "c".repeat(64);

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

// 100 USDC reservation, 25 bps fee.
const cashed = event(
  CONTRACT,
  "rsv_cashed",
  5n,
  xdr.ScVal.scvVec([addr(MERCHANT), i128(1_000_000_000n), i128(2_500_000n), i128(997_500_000n)]),
);
const settled = event(
  CONTRACT,
  "rsv_settled_rcpt",
  6n,
  xdr.ScVal.scvVec([
    addr(MERCHANT),
    xdr.ScVal.scvBytes(Buffer.alloc(32, 0xab)),
    i128(1_000_000_000n),
    i128(2_500_000n),
    i128(997_500_000n),
  ]),
);
const QUOTE = { ok: true, apiVersion: "1", pair: "USD/MXN", rate: 18.3, source: "bitso", isLive: true, generatedAt: "2026-12-02T10:00:00.000Z" };

describe("cash-out receipt", () => {
  it("reads validate_cashout from rsv_cashed", () => {
    const c = findCashout(decodeContractEvents([cashed]), CONTRACT);
    assert.deepEqual(c, {
      reservationId: "5",
      kind: "validate_cashout",
      merchant: MERCHANT,
      amount: "1000000000",
      fee: "2500000",
      net: "997500000",
      receiptHash: null,
    });
  });

  it("reads settle_with_receipt with the consumed receipt hash", () => {
    const c = findCashout(decodeContractEvents([settled]), CONTRACT);
    assert.equal(c.kind, "settle_with_receipt");
    assert.equal(c.receiptHash, "ab".repeat(32));
  });

  it("ignores events from another contract", () => {
    const foreign = event(OTHER_CONTRACT, "rsv_cashed", 5n, xdr.ScVal.scvVec([addr(MERCHANT), i128(1n), i128(0n), i128(1n)]));
    assert.throws(() => findCashout(decodeContractEvents([foreign]), CONTRACT), /found 0/);
  });

  it("does integer math for pesos", () => {
    assert.equal(expectedCentavos(1_000_000_000n, 18.3), 183_000n); // 100 USDC × 18.30 = $1,830.00
    assert.equal(expectedCentavos(10_000_000n, 17.111), 1_711n); // 1 USDC × 17.111 = $17.11
    assert.equal(parseMxn("1830"), 183_000n);
    assert.equal(parseMxn("1829.5"), 182_950n);
    assert.throws(() => parseMxn("1,830"), /must look like/);
    assert.equal(formatUnits(-50n, 2n), "-0.50");
  });

  it("records what was quoted, what was delivered and the difference", () => {
    const record = buildCashoutRecord({
      network: "stellar:testnet",
      contract: CONTRACT,
      cashoutTx: TX,
      cashout: findCashout(decodeContractEvents([cashed]), CONTRACT),
      quote: quoteFromBody(QUOTE),
      mxnDelivered: "1820",
      proofFiles: [Buffer.from("ticket.jpg bytes")],
      issuedAt: "2026-12-02T12:00:00.000Z",
    });
    assert.equal(record.usdc, "100.0000000");
    assert.equal(record.expectedMxn, "1830.00");
    assert.equal(record.mxnDelivered, "1820.00");
    assert.equal(record.differenceMxn, "-10.00");
    assert.equal(record.quote.quoteBodySha256, sha256Hex(canonicalJson(QUOTE)));
    assert.equal(record.mxnDeliveredSource, "merchant-reported-to-tia");
    assert.deepEqual(record.proofSha256, [sha256Hex("ticket.jpg bytes")]);
  });

  it("refuses a mock quote or another pair", () => {
    assert.throws(() => quoteFromBody({ ...QUOTE, mock: true }), /mock/);
    assert.throws(() => quoteFromBody({ ...QUOTE, pair: "EUR/MXN" }), /USD\/MXN/);
  });

  it("any change to the delivered pesos breaks the signature", () => {
    const signer = Keypair.random();
    const record = buildCashoutRecord({
      network: "stellar:testnet",
      contract: CONTRACT,
      cashoutTx: TX,
      cashout: findCashout(decodeContractEvents([cashed]), CONTRACT),
      quote: quoteFromBody(QUOTE),
      mxnDelivered: "1830",
      issuedAt: "2026-12-02T12:00:00.000Z",
    });
    const hex = cashoutRecordHash(record);
    const sig = signRecordHash(hex, signer);
    assert.equal(verifyRecordSignature(hex, signer.publicKey(), sig), true);
    const edited = { ...record, mxnDelivered: "1900.00" };
    assert.equal(verifyRecordSignature(cashoutRecordHash(edited), signer.publicKey(), sig), false);
  });
});
