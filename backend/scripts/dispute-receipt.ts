/**
 * Issue a decision receipt after `resolve_dispute` (testnet or mainnet).
 *
 *   npx tsx scripts/dispute-receipt.ts --resolve-tx <hash> \
 *     [--open-tx <hash> --reason-file motivo.pdf] \
 *     [--rationale-file decision.md] [--evidence foto1.jpg --evidence chat.pdf] \
 *     [--out receipt.json] [--dry-run] [--confirm-mainnet]
 *
 * Env: STELLAR_CONTRACT_ID (the escrow on that network), TIA_RECEIPT_SECRET (the same
 * key as the quote receipts, needed unless --dry-run), STELLAR_NETWORK / NIRIUM_NETWORK
 * (testnet by default; mainnet anchors on Nirium's mainnet node; they must agree),
 * STELLAR_RPC_URL (optional).
 *
 * It reads both transactions from Soroban RPC, takes the outcome from the
 * contract's own event, hashes the files locally and writes the full record to
 * --out (or stdout). Only the hash is anchored in Nirium. Nothing runs inside
 * the API: this is a manual step for the admin, off unless someone runs it.
 * Run it soon after the dispute closes: public RPC keeps transactions ~7 days.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import {
  anchorDecision,
  buildDisputeDecisionRecord,
  canonicalJson,
  decodeContractEvents,
  findDisputeOpening,
  findResolution,
  recordHash,
  resolveNetwork,
  type DecodedEvent, assertMainnetAllowed } from "../src/lib/disputeReceipt.js";

function parseArgs(argv: string[]) {
  const out: { resolveTx?: string; openTx?: string; reasonFile?: string; rationaleFile?: string; evidence: string[]; outFile?: string; dryRun: boolean; confirmMainnet: boolean } = {
    evidence: [],
    dryRun: false,
    confirmMainnet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      const value = argv[++i];
      if (!value) throw new Error(`${flag} needs a value`);
      return value;
    };
    if (flag === "--resolve-tx") out.resolveTx = next();
    else if (flag === "--open-tx") out.openTx = next();
    else if (flag === "--reason-file") out.reasonFile = next();
    else if (flag === "--rationale-file") out.rationaleFile = next();
    else if (flag === "--evidence") out.evidence.push(next());
    else if (flag === "--out") out.outFile = next();
    else if (flag === "--dry-run") out.dryRun = true;
    else if (flag === "--confirm-mainnet") out.confirmMainnet = true;
    else throw new Error(`unknown flag ${flag}`);
  }
  return out;
}

async function contractEvents(server: rpc.Server, hash: string): Promise<DecodedEvent[]> {
  const tx = await server.getTransaction(hash.toLowerCase());
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`tx ${hash} is ${tx.status} (not found means older than RPC retention, or wrong network)`);
  }
  return decodeContractEvents(tx.events.contractEventsXdr.flat());
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const net = resolveNetwork();
  if (!args.resolveTx) throw new Error("--resolve-tx is required");
  if (args.reasonFile && !args.openTx) throw new Error("--reason-file needs --open-tx");
  const contract = process.env.STELLAR_CONTRACT_ID?.trim();
  if (!contract) throw new Error("STELLAR_CONTRACT_ID is not set");

  const server = new rpc.Server(net.rpcUrl);
  const resolution = findResolution(await contractEvents(server, args.resolveTx), contract);
  const opening = args.openTx
    ? {
        tx: args.openTx,
        event: findDisputeOpening(await contractEvents(server, args.openTx), contract),
        reasonFile: args.reasonFile ? readFileSync(args.reasonFile) : undefined,
      }
    : null;

  const record = buildDisputeDecisionRecord({
    network: net.network,
    contract,
    resolveTx: args.resolveTx,
    resolution,
    opening,
    rationaleFile: args.rationaleFile ? readFileSync(args.rationaleFile) : null,
    evidenceFiles: args.evidence.map((path) => readFileSync(path)),
  });
  const hex = recordHash(record);
  const json = `${JSON.stringify(record, null, 2)}\n`;
  if (args.outFile) writeFileSync(args.outFile, json);
  else process.stdout.write(json);
  console.error(`${net.network} record sha256: ${hex} (canonical: ${canonicalJson(record).length} bytes)`);

  if (args.dryRun) {
    console.error("dry run: nothing signed or anchored");
    return;
  }
  assertMainnetAllowed(net, args.confirmMainnet, "pass --confirm-mainnet to sign and anchor on mainnet");
  const secret = process.env.TIA_RECEIPT_SECRET?.trim();
  if (!secret) throw new Error("TIA_RECEIPT_SECRET is not set (use --dry-run to only build the record)");
  const signer = Keypair.fromSecret(secret);
  const anchor = await anchorDecision(hex, signer, net.niriumUrl);
  console.error(`anchored: cid ${anchor.cid} at ${anchor.anchoredAt}, signer ${signer.publicKey()}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
