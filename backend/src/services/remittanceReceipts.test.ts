import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { Address, Contract, Keypair, StrKey, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { canonicalJson, sha256Hex, verifyRecordSignature } from "../lib/disputeReceipt.js";
import { getKvBackend, resetKvBackendForTests } from "./kvStore.js";
import { ContextExistsError, cursorLedger, depsFromEnv, getReceipts, parseContext, saveContext, scan, tryIssue, type Anchor, type Deps } from "./remittanceReceipts.js";
import { receiptsRouter } from "../routes/receipts.js";

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const OTHER = StrKey.encodeContract(Buffer.alloc(32, 9));
const VERIFIER = Keypair.random().publicKey();
const MERCHANT = Keypair.random().publicKey();
const SENDER = Keypair.random().publicKey();
const REASON = Buffer.from("receiver says the merchant handed over less cash");

const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const addr = (g: string) => Address.fromString(g).toScVal();

let ledger = 100;
function ev(name: string, id: bigint, value: xdr.ScVal, opts: { contract?: string; ok?: boolean } = {}): rpc.Api.EventResponse {
  ledger++;
  return {
    id: `${ledger}-1`,
    type: "contract",
    ledger,
    ledgerClosedAt: "2026-12-02T18:00:00Z",
    transactionIndex: 1,
    operationIndex: 0,
    inSuccessfulContractCall: opts.ok ?? true,
    txHash: ledger.toString(16).padStart(64, "0"),
    contractId: new Contract(opts.contract ?? CONTRACT),
    topic: [nativeToScVal(name, { type: "symbol" }), nativeToScVal(id, { type: "u64" })],
    value,
  } as unknown as rpc.Api.EventResponse;
}

/** Fake RPC: every getEvents returns what was pushed since the last call. */
function fakeSource() {
  const queue: rpc.Api.EventResponse[] = [];
  let calls = 0;
  return {
    queue,
    get calls() {
      return calls;
    },
    source: {
      async getHealth() {
        return { oldestLedger: 50, latestLedger: 500 };
      },
      async getEvents() {
        calls++;
        const events = queue.splice(0, queue.length);
        return { events, cursor: `c${calls}`, latestLedger: 500, oldestLedger: 50 } as unknown as rpc.Api.GetEventsResponse;
      },
    },
  };
}

function setup(anchor?: Anchor) {
  resetKvBackendForTests();
  const src = fakeSource();
  const anchored: { hex: string; tag: string }[] = [];
  const signer = Keypair.random();
  const deps: Deps = {
    kv: getKvBackend(),
    source: src.source,
    signer,
    network: "stellar:testnet",
    contract: CONTRACT,
    now: () => new Date("2026-12-02T18:30:00.000Z"),
    anchor:
      anchor ??
      (async (hex, _s, tag) => {
        anchored.push({ hex, tag });
        return { cid: `Qm${hex.slice(0, 10)}`, anchoredAt: "2026-12-02T18:30:01.000Z" };
      }),
  };
  return { deps, src, anchored, signer };
}

const QUOTE = { ok: true, pair: "USD/MXN", rate: 18.3, source: "bitso", generatedAt: "2026-12-02T10:00:00.000Z" };
const hex = (c: string) => c.repeat(64);

beforeEach(() => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
});

describe("automatic remittance receipts", () => {
  it("issues the verification receipt when the event arrives after the context", async () => {
    const { deps, src, anchored, signer } = setup();
    await saveContext(deps, "3", "verification", { checks: [{ name: "phone_otp", evidenceSha256: hex("a") }, { name: "id_document", evidenceSha256: hex("b") }] });
    src.queue.push(ev("rsv_verified", 3n, addr(VERIFIER)));
    const result = await scan(deps);
    assert.equal(result.issued.length, 1);
    const [r] = result.issued;
    assert.equal(r.step, "verification");
    assert.equal(anchored[0].tag, "tia-verification");
    const record = r.record as { verifiedBy: string; checks: { name: string }[] };
    assert.equal(record.verifiedBy, VERIFIER);
    assert.deepEqual(record.checks.map((c) => c.name), ["id_document", "phone_otp"]);
    assert.equal(r.sha256, sha256Hex(canonicalJson(r.record)));
    assert.equal(verifyRecordSignature(r.sha256, signer.publicKey(), r.signature), true);
  });

  it("waits for context when the cash-out event comes first, then issues once", async () => {
    const { deps, src, anchored } = setup();
    src.queue.push(ev("rsv_cashed", 5n, xdr.ScVal.scvVec([addr(MERCHANT), i128(1_000_000_000n), i128(2_500_000n), i128(997_500_000n)])));
    const first = await scan(deps);
    assert.equal(first.issued.length, 0);
    assert.deepEqual(first.waiting, [{ reservationId: "5", step: "cashout" }]);

    await saveContext(deps, "5", "cashout", { quote: QUOTE, mxnDelivered: "1820", proofSha256: [hex("c")] });
    const r = await tryIssue(deps, "5", "cashout");
    assert.ok(r);
    const record = r.record as { expectedMxn: string; differenceMxn: string; proofSha256: string[] };
    assert.equal(record.expectedMxn, "1830.00");
    assert.equal(record.differenceMxn, "-10.00");
    assert.deepEqual(record.proofSha256, [hex("c")]);

    assert.equal(await tryIssue(deps, "5", "cashout"), null);
    await scan(deps);
    assert.equal(anchored.length, 1);
    await assert.rejects(saveContext(deps, "5", "cashout", { rate: 18, mxnDelivered: "1" }), /already issued/);
  });

  it("ties the dispute decision to the reason stored by open_dispute", async () => {
    const { deps, src } = setup();
    src.queue.push(ev("rsv_disputed", 8n, xdr.ScVal.scvVec([addr(SENDER), xdr.ScVal.scvBytes(Buffer.from(sha256Hex(REASON), "hex"))])));
    src.queue.push(ev("dispute_resolved_refund", 8n, xdr.ScVal.scvVec([addr(SENDER), i128(50_000_000n)])));
    await scan(deps);
    await saveContext(deps, "8", "dispute", { reasonSha256: sha256Hex(REASON), rationaleSha256: hex("d"), evidenceSha256: [hex("f"), hex("e")] });
    const r = await tryIssue(deps, "8", "dispute");
    assert.ok(r);
    const record = r.record as { decision: { outcome: string }; openDispute: { reasonDocumentMatches: boolean; openedBy: string }; evidenceSha256: string[] };
    assert.equal(record.decision.outcome, "refund_to_sender");
    assert.equal(record.openDispute.reasonDocumentMatches, true);
    assert.equal(record.openDispute.openedBy, SENDER);
    assert.deepEqual(record.evidenceSha256, [hex("e"), hex("f")]);
  });

  it("refuses a dispute reason that does not match the on-chain reason_hash", async () => {
    const { deps, src, anchored } = setup();
    src.queue.push(ev("rsv_disputed", 9n, xdr.ScVal.scvVec([addr(SENDER), xdr.ScVal.scvBytes(Buffer.from(sha256Hex(REASON), "hex"))])));
    src.queue.push(ev("dispute_resolved_merchant", 9n, xdr.ScVal.scvVec([addr(MERCHANT), i128(10n), i128(0n), i128(10n)])));
    await scan(deps);
    await saveContext(deps, "9", "dispute", { reasonSha256: hex("0") });
    await assert.rejects(tryIssue(deps, "9", "dispute"), /does not hash/);
    assert.equal(anchored.length, 0);
    assert.deepEqual(await getReceipts(deps, "9"), []);
  });

  it("ignores other contracts and failed calls, and keeps the cursor", async () => {
    const { deps, src } = setup();
    src.queue.push(ev("rsv_verified", 1n, addr(VERIFIER), { contract: OTHER }));
    src.queue.push(ev("rsv_verified", 2n, addr(VERIFIER), { ok: false }));
    const result = await scan(deps);
    assert.equal(result.events, 2);
    assert.equal(result.stored, 0);
    assert.equal(result.cursor, "c1");
    assert.equal(await deps.kv.get(`rr:stellar:testnet:${CONTRACT}:cursor`), "c1");
  });

  it("retries on the next scan when anchoring fails", async () => {
    let fail = true;
    const { deps, src } = setup(async () => {
      if (fail) throw new Error("node down");
      return { cid: "QmOk", anchoredAt: "2026-12-02T18:31:00.000Z" };
    });
    await saveContext(deps, "4", "verification", { checks: [{ name: "phone_otp", evidenceSha256: hex("a") }] });
    src.queue.push(ev("rsv_verified", 4n, addr(VERIFIER)));
    const first = await scan(deps);
    assert.deepEqual(first.failed, [{ reservationId: "4", step: "verification", error: "node down" }]);
    fail = false;
    const second = await scan(deps);
    assert.equal(second.issued[0]?.cid, "QmOk");
    assert.deepEqual(second.failed, []);
  });

  it("reads the ledger out of a getEvents cursor", () => {
    assert.equal(cursorLedger("0025484347364605951-4294967295"), 5933536);
    assert.equal(cursorLedger("c1"), null);
  });

  it("keeps personal data out of check names", () => {
    assert.throws(() => parseContext("verification", { checks: [{ name: "Juan Perez INE", evidenceSha256: hex("a") }] }), /no personal data/);
    assert.throws(() => parseContext("cashout", { mxnDelivered: "100" }), /quote/);
    assert.throws(() => parseContext("dispute", { evidenceSha256: ["nothex"] }), /64 hex/);
  });
});

describe("receipts routes", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("answers 503 while REMITTANCE_RECEIPTS is off", async () => {
    delete process.env.REMITTANCE_RECEIPTS;
    const app = express().use(express.json()).use("/receipts", receiptsRouter(() => setup().deps));
    const res = await request(app).get("/receipts/1");
    assert.equal(res.status, 503);
  });

  it("context needs the override secret, issues in the same call, and hides the record unless public", async () => {
    process.env.REMITTANCE_RECEIPTS = "true";
    process.env.TIA_MANUAL_OVERRIDE_SECRET = "s3cret";
    delete process.env.REMITTANCE_RECEIPTS_PUBLIC;
    const { deps, src } = setup();
    const app = express().use(express.json()).use("/receipts", receiptsRouter(() => deps));
    const body = { step: "verification", reservationId: "6", checks: [{ name: "phone_otp", evidenceSha256: hex("a") }] };

    assert.equal((await request(app).post("/receipts/context").send(body)).status, 401);

    src.queue.push(ev("rsv_verified", 6n, addr(VERIFIER)));
    const res = await request(app).post("/receipts/context").set("Authorization", "Bearer s3cret").send(body);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "issued");

    const pub = await request(app).get("/receipts/6");
    assert.equal(pub.body.receipts.length, 1);
    assert.equal(pub.body.receipts[0].record, undefined);
    process.env.REMITTANCE_RECEIPTS_PUBLIC = "true";
    const full = await request(app).get("/receipts/6");
    assert.equal(full.body.receipts[0].record.v, "tia-verification-v1");
  });
});

describe("review fixes (#50)", () => {
  it("anchoring on mainnet is refused without REMITTANCE_RECEIPTS_ALLOW_MAINNET", async () => {
    const base = {
      STELLAR_NETWORK: "mainnet",
      NIRIUM_NETWORK: "mainnet",
      STELLAR_CONTRACT_ID: CONTRACT,
      TIA_RECEIPT_SECRET: Keypair.random().secret(),
    };
    const deps = depsFromEnv(base);
    assert.equal(deps.network, "stellar:pubnet");
    await assert.rejects(deps.anchor("a".repeat(64), deps.signer, "tia-dispute"), /REMITTANCE_RECEIPTS_ALLOW_MAINNET/);
  });

  it("a saved context is final unless the backend sends replace: true", async () => {
    const { deps } = setup();
    await saveContext(deps, "6", "cashout", { rate: 18, mxnDelivered: "1800" });
    await assert.rejects(saveContext(deps, "6", "cashout", { rate: 18, mxnDelivered: "1" }), (err) => err instanceof ContextExistsError);
    const replaced = await saveContext(deps, "6", "cashout", { rate: 18, mxnDelivered: "1790", replace: true });
    assert.equal((replaced as { mxnDelivered: string }).mxnDelivered, "1790");
  });

  it("testnet anchoring needs no extra opt-in (the guard only blocks mainnet)", () => {
    const deps = depsFromEnv({ STELLAR_CONTRACT_ID: CONTRACT, TIA_RECEIPT_SECRET: Keypair.random().secret() });
    assert.equal(deps.network, "stellar:testnet");
  });
});
