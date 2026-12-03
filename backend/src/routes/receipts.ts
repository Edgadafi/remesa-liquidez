/**
 * Automatic remittance receipts (see services/remittanceReceipts.ts).
 *
 *   POST /receipts/context        TIA's backend sends the off-chain half of a step, server to server
 *                                 (override secret; never from a browser: CORS is open). Final once
 *                                 saved unless the body says replace: true.
 *   GET|POST /receipts/scan       read new escrow events and issue what is ready (cron secret)
 *   GET  /receipts/:reservationId receipts for one reservation
 *
 * Mounted outside /v1, so it never goes through the x402 paywall.
 * Every route answers 503 unless REMITTANCE_RECEIPTS=true.
 */

import { Router, type Request, type Response, type NextFunction } from "express";
import { requireCronSecret, requireOverrideSecret } from "../middleware/overrideAuth.js";
import {
  STEPS,
  depsFromEnv,
  getReceipts,
  receiptsEnabled,
  recordsPublic,
  saveContext,
  ContextExistsError,
  scan,
  tryIssue,
  type Deps,
  type Step,
} from "../services/remittanceReceipts.js";

export function receiptsRouter(makeDeps: () => Deps = () => depsFromEnv()): Router {
  const router = Router();

  router.use((_req: Request, res: Response, next: NextFunction) => {
    if (!receiptsEnabled()) {
      res.status(503).json({ ok: false, agent: "TIA", error: "Receipts disabled — set REMITTANCE_RECEIPTS=true" });
      return;
    }
    next();
  });

  router.post("/context", requireOverrideSecret, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const step = body.step as Step;
    const reservationId = String(body.reservationId ?? "");
    if (!STEPS.includes(step)) {
      res.status(400).json({ ok: false, error: `step must be one of ${STEPS.join(", ")}` });
      return;
    }
    let deps: Deps;
    try {
      deps = makeDeps();
    } catch (err) {
      res.status(503).json({ ok: false, error: (err as Error).message });
      return;
    }
    try {
      await saveContext(deps, reservationId, step, body);
    } catch (err) {
      res.status(err instanceof ContextExistsError ? 409 : 400).json({ ok: false, error: (err as Error).message });
      return;
    }
    try {
      // The event may already be on-chain: read it now so the receipt comes out in the same call.
      await scan(deps, 3);
      const receipt = await tryIssue(deps, reservationId, step);
      const existing = receipt ?? (await getReceipts(deps, reservationId)).find((r) => r.step === step) ?? null;
      res.json({ ok: true, status: existing ? "issued" : "waiting-for-event", receipt: existing });
    } catch (err) {
      console.error("[POST /receipts/context]", (err as Error).message);
      res.status(202).json({ ok: true, status: "saved, issue failed; the next scan retries", error: (err as Error).message });
    }
  });

  const runScan = async (_req: Request, res: Response) => {
    try {
      const result = await scan(makeDeps());
      res.json({
        ok: true,
        events: result.events,
        issued: result.issued.map((r) => ({ reservationId: r.reservationId, step: r.step, cid: r.cid })),
        waitingForContext: result.waiting,
        failed: result.failed,
      });
    } catch (err) {
      console.error("[/receipts/scan]", (err as Error).message);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  };
  router.get("/scan", requireCronSecret, runScan);
  router.post("/scan", requireCronSecret, runScan);

  router.get("/:reservationId", async (req: Request, res: Response) => {
    let deps: Deps;
    try {
      deps = makeDeps();
    } catch (err) {
      res.status(503).json({ ok: false, error: (err as Error).message });
      return;
    }
    const full = recordsPublic();
    const receipts = (await getReceipts(deps, String(req.params.reservationId))).map((r) => ({
      step: r.step,
      sha256: r.sha256,
      signer: r.signer,
      signature: r.signature,
      cid: r.cid,
      anchoredAt: r.anchoredAt,
      ...(full ? { record: r.record } : {}),
    }));
    res.json({ ok: true, network: deps.network, contract: deps.contract, receipts });
  });

  return router;
}
