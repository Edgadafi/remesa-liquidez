import express from "express";
import { x402Serve } from "nirium";
import tiaRouter from "./routes/tia.js";
import premiumRouter from "./routes/premium.js";
import v1Router from "./routes/v1.js";
import leadsRouter from "./routes/leads.js";
import { receiptsRouter } from "./routes/receipts.js";
import { publicOrigin } from "./middleware/publicOrigin.js";
import { envInt, rateLimit } from "./middleware/rateLimit.js";
import {
  paymentHeaderLimits,
  paymentReplayGuard,
} from "./middleware/paymentGuard.js";
import { merktopFreeTier } from "./middleware/merktopFreeTier.js";
import { auditTrail } from "./middleware/auditTrail.js";
import { observePaidPhases } from "./middleware/x402PhaseLog.js";
import { paidReceiptCapture } from "./middleware/paidReceiptCapture.js";
import { hasDurableKv } from "./services/kvStore.js";
import { getProvaStatus } from "./services/prova.js";
import {
  getX402ServeConfig,
  getX402Status,
  getX402V1ServeConfig,
  isX402Enabled,
  type X402MountState,
} from "./services/x402Config.js";

/** Motivo de /health. No usa el mensaje del SDK: puede arrastrar config. */
function x402MountFailureReason(): string {
  const missing: string[] = [];
  if (!process.env.STELLAR_PAY_TO?.trim()) missing.push("STELLAR_PAY_TO");
  if (!process.env.X402_FACILITATOR_API_KEY?.trim()) {
    missing.push("X402_FACILITATOR_API_KEY");
  }
  if (missing.length > 0) return `no montado: falta ${missing.join(" y ")}`;
  return "no montado";
}

export function createApp() {
  const app = express();

  app.disable("x-powered-by");

  // Vercel termina TLS antes de Express: sin esto req.protocol es "http".
  // Es solo el fallback del resource.url del 402 — el mecanismo principal
  // es PUBLIC_BASE_URL (middleware/publicOrigin.ts).
  app.set("trust proxy", 1);

  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-PAYMENT, Payment-Signature, X-TIA-Channel-Key, X-TIA-Agent"
    );
    // El browser solo puede leer PAYMENT-REQUIRED (el 402), PAYMENT-RESPONSE
    // (el recibo del 200) y X-TIA-Free-Remaining si la respuesta misma los
    // expone. El preflight no cuenta: Access-Control-Expose-Headers va en el
    // recurso, no en el OPTIONS.
    res.setHeader(
      "Access-Control-Expose-Headers",
      "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-TIA-Free-Remaining, X-TIA-Audit-Hash"
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  app.options("*", (_req, res) => res.sendStatus(204));

  // Rate limiting sliding-window por IP, ANTES de parsear body (rechazo
  // barato). Durable con Upstash; en memoria por instancia sin él.
  const rlWindowMs = envInt("RATE_LIMIT_WINDOW_SECONDS", 60) * 1000;
  app.use(
    ["/premium", "/v1"],
    rateLimit({
      max: envInt("RATE_LIMIT_MAX", 30),
      windowMs: rlWindowMs,
      keyPrefix: "paid",
    })
  );
  app.use(
    ["/api/tia", "/api/lidia"],
    rateLimit({
      max: envInt("RATE_LIMIT_NOTIFY_MAX", 60),
      windowMs: rlWindowMs,
      keyPrefix: "notify",
    })
  );
  // Recibos: el GET público usa IDs consecutivos y va fuera de /v1, así que tiene su propio límite.
  app.use(
    "/receipts",
    rateLimit({
      max: envInt("RATE_LIMIT_RECEIPTS_MAX", 30),
      windowMs: rlWindowMs,
      keyPrefix: "receipts",
    })
  );
  // Lead-gate del reporte: más estricto que /v1 de pago; fuera de x402.
  app.use(
    "/v1/leads",
    rateLimit({
      max: envInt("RATE_LIMIT_LEADS_MAX", 10),
      windowMs: rlWindowMs,
      keyPrefix: "leads",
    })
  );

  // Límites de body por superficie: 12mb SOLO para notify (audioBase64 TTS);
  // el resto de la API opera con payloads chicos — 100kb es de sobra.
  app.use(["/api/tia", "/api/lidia"], express.json({ limit: "12mb" }));
  app.use(express.json({ limit: "100kb" }));

  const x402Mount: X402MountState = { mounted: false, reason: null };

  // Lead-gate del PDF: montado ANTES de x402 para que /v1/leads/* no
  // entre al middleware de cobro ni al replay guard de pagos.
  app.use("/v1/leads", leadsRouter);

  // Recibos automáticos de cada paso de la remesa (off salvo REMITTANCE_RECEIPTS=true).
  // Fuera de /v1: nunca pasa por el cobro x402.
  app.use("/receipts", receiptsRouter());

  app.get("/health", async (_req, res) => {
    const prova = await getProvaStatus();
    const x402 = getX402Status(x402Mount);
    res.json({
      ok: true,
      agent: "TIA",
      service: "remesa-tia-backend",
      timestamp: new Date().toISOString(),
      prova,
      x402,
    });
  });

  const premiumEndpoints = isX402Enabled()
    ? `<li><code>GET /premium/bridge-quote</code> (x402)</li>
<li><code>GET /premium/fx</code> (x402)</li>
<li><code>GET /v1/quote</code> (x402)</li>
<li><code>GET /v1/route?amount=USD</code> (x402)</li>
<li><code>POST /v1/alert</code> (x402)</li>
<li><code>POST /v1/alert/check</code> (Bearer cron)</li>`
    : "";

  app.get("/", (_req, res) => {
    res.type("html").send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"/><title>holatia.app — TIA Backend</title></head>
<body style="font-family:system-ui;background:#0b0d12;color:#e7e9ee;padding:2rem">
<h1>Remesa <span style="color:#5eebc4">TIA</span> Backend</h1>
<p>Agente de notificaciones — <a href="https://holatia.app" style="color:#5eebc4">holatia.app</a></p>
<ul>
<li><code>GET /health</code></li>
<li><code>POST /api/tia/notify</code></li>
<li><code>POST /api/tia/manual-notify</code> (override, Bearer secret)</li>
<li><code>POST /api/lidia/notify</code> (alias legacy)</li>
${premiumEndpoints}
</ul>
</body></html>`);
  });

  if (isX402Enabled()) {
    try {
      const x402Config = getX402ServeConfig();

      // Guardas del X-PAYMENT antes del middleware de cobro: tamaño acotado
      // y single-use (replay/free-shopping) — ver middleware/paymentGuard.ts.
      // En producción el replay guard es fail-closed: sin Upstash, los
      // requests pagados reciben 503. Avisar en el arranque, no al primer 503.
      if (
        !hasDurableKv() &&
        (process.env.NODE_ENV === "production" || process.env.VERCEL)
      ) {
        console.error(
          "[TIA] x402 SIN store durable: el replay guard rechazará requests pagados (503) hasta configurar UPSTASH_REDIS_REST_URL/TOKEN"
        );
      }
      app.use(["/premium", "/v1"], paymentHeaderLimits(), paymentReplayGuard());

      app.use("/premium", publicOrigin(), x402Serve(x402Config));
      app.use("/premium", premiumRouter);

      // Stack de valor v1 — mismo x402 exact + facilitador; solo cambian rutas
      // y precios. /v1/alert/check no está en las rutas cobradas: pasa el
      // middleware x402 sin pago y lo protege su propio Bearer (cron).
      //
      // Cupo gratis Merktop: merktopFreeTier corre ANTES del cobro y, si
      // concede la llamada (llave válida + cupo + vigencia), marca
      // res.locals.merktopFree y el wrapper salta el middleware x402 para
      // ese request. Para todo lo demás el flujo de pago es EXACTAMENTE el
      // mismo de siempre (precios, payTo y facilitador intactos).
      const v1Config = getX402V1ServeConfig();
      const v1Payment = x402Serve(v1Config);
      app.use(
        "/v1",
        publicOrigin(),
        merktopFreeTier(),
        (req: express.Request, res: express.Response, next: express.NextFunction) => {
          if (res.locals.merktopFree === true) {
            next();
            return;
          }
          observePaidPhases(req, res, () => {
            v1Payment(req, res, next);
          });
        }
      );
      app.use("/v1", auditTrail());
      app.use("/v1", paidReceiptCapture());
      app.use("/v1", v1Router);

      x402Mount.mounted = true;
      x402Mount.reason = null;
      console.log(
        `[TIA] x402 premium API enabled (${x402Config.network}) → ${[
          ...Object.keys(x402Config.routes).map((r) => `/premium ${r}`),
          ...Object.keys(v1Config.routes).map((r) => `/v1 ${r}`),
        ].join(", ")}`
      );
    } catch {
      x402Mount.mounted = false;
      x402Mount.reason = x402MountFailureReason();
      console.error("[TIA] x402 setup failed:", x402Mount.reason);
    }
  }

  app.use("/api/tia", tiaRouter);
  // Alias legacy — mismo handler hasta deprecar remesa-blink routes
  app.use("/api/lidia", tiaRouter);

  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      // Solo message + stack: volcar el objeto entero puede arrastrar el
      // request adjunto en errores de fetch/SDK — y con él los headers
      // X-PAYMENT / Authorization, que nunca deben tocar logs.
      console.error("[TIA] unhandled:", err.stack ?? err.message ?? String(err));

      // Errores del body-parser (413 payload too large, 400 JSON inválido)
      // conservan su status; el resto es 500 genérico sin detalles internos.
      const status =
        typeof err.status === "number" && err.status >= 400 && err.status < 500
          ? err.status
          : 500;
      res.status(status).json({
        ok: false,
        agent: "TIA",
        error: status === 500 ? "Internal error" : err.message,
      });
    }
  );

  return app;
}
