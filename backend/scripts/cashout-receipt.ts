/**
 * Issue a cash-out receipt after `validate_cashout` or `settle_with_receipt` (testnet only).
 *
 *   npx tsx scripts/cashout-receipt.ts --cashout-tx <hash> \
 *     --quote-file quote.json --mxn-delivered 1830.00 \
 *     [--proof ticket.jpg] [--out receipt.json] [--dry-run]
 *
 * --quote-file is the body of the /v1/quote response shown to the sender, saved as
 * JSON (its canonical sha256 equals the bodySha256 of TIA's quote audit envelope).
 * Or pass --rate 18.30 when there is no saved quote.
 * --mxn-delivered is the cash the merchant reported handing over.
 *
 * Env: STELLAR_CONTRACT_ID, TIA_RECEIPT_SECRET (unless --dry-run), STELLAR_RPC_URL (optional).
 * Off unless someone runs it; nothing changes in the API or the remittance flow.
 * Run it soon after the cash-out: public RPC keeps transactions ~7 days.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { anchorRecordHash, canonicalJson, decodeContractEvents } from "../src/lib/disputeReceipt.js";
import { buildCashoutRecord, cashoutRecordHash, findCashout, quoteFromBody, type QuoteRef } from "../src/lib/cashoutReceipt.js";

function parseArgs(argv: string[]) {
  const out: { cashoutTx?: string; quoteFile?: string; rate?: number; mxnDelivered?: string; proof: string[]; outFile?: string; dryRun: boolean } = {
    proof: [],
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      const value = argv[++i];
      if (!value) throw new Error(`${flag} needs a value`);
      return value;
    };
    if (flag === "--cashout-tx") out.cashoutTx = next();
    else if (flag === "--quote-file") out.quoteFile = next();
    else if (flag === "--rate") out.rate = Number(next());
    else if (flag === "--mxn-delivered") out.mxnDelivered = next();
    else if (flag === "--proof") out.proof.push(next());
    else if (flag === "--out") out.outFile = next();
    else if (flag === "--dry-run") out.dryRun = true;
    else throw new Error(`unknown flag ${flag}`);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const nets = [process.env.NIRIUM_NETWORK, process.env.STELLAR_NETWORK].map((v) => v?.trim().toLowerCase());
  if (nets.some((v) => v === "mainnet" || v === "pubnet")) {
    throw new Error("testnet only: the mainnet escrow (v0_b2) is not safe for third-party funds");
  }
  if (!args.cashoutTx) throw new Error("--cashout-tx is required");
  if (!args.mxnDelivered) throw new Error("--mxn-delivered is required (pesos the merchant reported handing over)");
  if (!args.quoteFile && args.rate === undefined) throw new Error("--quote-file or --rate is required");
  const contract = process.env.STELLAR_CONTRACT_ID?.trim();
  if (!contract) throw new Error("STELLAR_CONTRACT_ID is not set");

  const quote: QuoteRef = args.quoteFile
    ? quoteFromBody(JSON.parse(readFileSync(args.quoteFile, "utf8")))
    : { pair: "USD/MXN", rate: args.rate as number, quotedAt: null, quoteBodySha256: null };

  const server = new rpc.Server(process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org");
  const tx = await server.getTransaction(args.cashoutTx.toLowerCase());
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`tx ${args.cashoutTx} is ${tx.status} (not found means older than RPC retention, or wrong network)`);
  }
  const cashout = findCashout(decodeContractEvents(tx.events.contractEventsXdr.flat()), contract);

  const record = buildCashoutRecord({
    contract,
    cashoutTx: args.cashoutTx,
    cashout,
    quote,
    mxnDelivered: args.mxnDelivered,
    proofFiles: args.proof.map((p) => readFileSync(p)),
  });
  const hex = cashoutRecordHash(record);
  const json = `${JSON.stringify(record, null, 2)}\n`;
  if (args.outFile) writeFileSync(args.outFile, json);
  else process.stdout.write(json);
  console.error(`record sha256: ${hex} (canonical: ${canonicalJson(record).length} bytes)`);
  console.error(`quoted ${record.expectedMxn} MXN, delivered ${record.mxnDelivered} MXN, difference ${record.differenceMxn}`);

  if (args.dryRun) {
    console.error("dry run: nothing signed or anchored");
    return;
  }
  const secret = process.env.TIA_RECEIPT_SECRET?.trim();
  if (!secret) throw new Error("TIA_RECEIPT_SECRET is not set (use --dry-run to only build the record)");
  const signer = Keypair.fromSecret(secret);
  const anchor = await anchorRecordHash(hex, signer, "tia-cashout");
  console.error(`anchored: cid ${anchor.cid} at ${anchor.anchoredAt}, signer ${signer.publicKey()}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
