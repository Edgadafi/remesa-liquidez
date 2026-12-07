/**
 * Holatia / TIA public site i18n (ES default, EN optional).
 * Preference key: localStorage["tia-lang"] = "es" | "en"
 */
(function (global) {
  var STORAGE_KEY = "tia-lang";
  var SUPPORTED = { es: true, en: true };

  var dict = {
    es: {
      "meta.title": "TIA — Comparador de rutas USD→MXN con recibos verificables (prototipo en testnet)",
      "meta.description": "Comparador de rutas USD→MXN con recibos verificables en IPFS. Prototipo en testnet. TIA compara y cotiza; no ejecuta ni custodia pagos.",
      "meta.ogDescription": "Compara y cotiza rutas USD→MXN. Recibos verificables en IPFS. Prototipo en testnet. No ejecuta ni custodia pagos.",
      "a11y.skip": "Saltar al contenido",
      "a11y.brand": "TIA, inicio",
      "a11y.lang": "Idioma",
      "nav.menu": "Menú",
      "nav.how": "Cómo funciona",
      "nav.demo": "Demo en vivo",
      "nav.audit": "Auditoría IPFS",
      "nav.docs": "Documentación API",
      "nav.evidence": "Ver evidencia técnica",
      "hero.badge": "Prototipo en testnet · Recibos verificables en IPFS",
      "hero.h1": "Inteligencia de rutas USD→MXN y recibos verificables para fintechs cross-border.",
      "hero.lede": "Capa de inteligencia para fintechs, wallets y agentes de pago: cotización USD→MXN, comparación de rutas y trazabilidad verificable. Corredor EE. UU.–México (~US$63.3B anuales). <strong>TIA compara y cotiza; no ejecuta pagos, no custodia fondos ni sustituye un SPEI.</strong>",
      "hero.ctaEvidence": "Ver evidencia técnica",
      "hero.ctaDemo": "Probar comparación en vivo",
      "hero.metric1": "Costo promedio de mercado (World Bank, no es una medición de TIA)",
      "hero.metric2": "FX de referencia: bid, ask y spread",
      "hero.metric3": "Recibos firmados (ed25519), no anclados on-chain",
      "problem.eyebrow": "El problema",
      "problem.h2": "Spreads opacos y sin rastro auditable",
      "problem.lead": "Las fintechs del corredor pierden margen cuando el costo real vive en el tipo de cambio, no en la comisión visible, y no queda un recibo verificable de cada decisión. TIA es una capa de inteligencia sobre tus rieles actuales: no sustituye al procesador de pagos.",
      "problem.card1.h": "Precios opacos",
      "problem.card1.p": "Fees y spreads mezclados hacen difícil saber qué cuesta de verdad una transferencia USD→MXN.",
      "problem.card2.h": "Sin auditoría de la cotización",
      "problem.card2.p": "Cuando compliance pregunta “¿con qué tipo de cambio decidimos?”, no hay un hash público que mostrar.",
      "problem.card3.h": "Fricción regulatoria innecesaria",
      "problem.card3.p": "Integrar un riel que custodia fondos implica licencias. TIA no toca el dinero.",
      "how.eyebrow": "Cómo funciona",
      "how.h2": "Cuatro pasos. Tú ejecutas el pago.",
      "how.lead": "El flujo termina en una señal y un recibo. La liquidación ocurre en los rieles de la fintech, no en TIA.",
      "how.s1.h": "Cotizar",
      "how.s1.p": "Tipo de cambio USD/MXN de referencia Bitso: bid, ask y spread.",
      "how.s2.h": "Comparar rutas",
      "how.s2.p": "Estimación de costos y tiempos entre rieles y off-ramps (SPEI / stablecoins). No es una cotización ejecutable.",
      "how.s3.h": "Decidir",
      "how.s3.p": "Señales claras para que tu tesorería ejecute en el momento que elija, sobre tus rieles.",
      "how.s4.h": "Auditar",
      "how.s4.p": "Recibo con firma ed25519 anclado en IPFS. Header <code>X-TIA-Audit-Hash</code>. Verificable en <code>/v1/audit/&lt;hash&gt;</code>.",
      "demo.eyebrow": "Demo en vivo",
      "demo.h2": "Compara rutas USD→MXN",
      "demo.lead": "Monto de referencia: US$412 (remesa promedio Banxico). Compara rieles frente al costo promedio reportado del corredor (~4.54%, World Bank; ~US$63.3B anuales). Las cifras por ruta son supuestos del modelo TIA. Si la API cobra x402, verás una estimación ilustrativa — no un pago ejecutado.",
      "demo.amountLabel": "Monto en USD",
      "demo.submit": "Comparar rutas USD→MXN",
      "demo.th.rail": "Riel",
      "demo.th.mxn": "MXN estimado",
      "demo.th.cost": "Costo",
      "demo.th.time": "Tiempo",
      "demo.receipt.h": "Recibo verificable",
      "demo.receipt.rate": "Tasa USD/MXN",
      "demo.receipt.ts": "Timestamp",
      "demo.receipt.cid": "CID IPFS",
      "demo.receipt.sig": "Firma ed25519",
      "demo.receipt.hash": "Audit hash",
      "demo.receipt.verify": "Verificar en /v1/audit",
      "demo.receipt.privacy": "Privacidad por diseño: este recibo no almacena PII ni hashes de transacciones privadas, solo la huella criptográfica de la cotización. Vive en IPFS (Nirium Audit Trail), no on-chain, y no sustituye un libro mayor ni un SPEI.",
      "audit.eyebrow": "Auditoría y cumplimiento",
      "audit.h2": "Respaldo verificable para cada tipo de cambio cotizado",
      "audit.lead": "Protege a tu fintech ante aclaraciones de clientes o revisiones internas. Cada consulta a <code>/v1/quote</code> y <code>/v1/route</code> devuelve un recibo firmado (ed25519) y anclado en IPFS (Nirium Audit Trail) para comprobar qué cotización existía y cuándo—sin guardar PII ni hashes de pago, y sin anclaje on-chain.",
      "audit.card1.h": "Respaldo ante disputas",
      "audit.card1.p": "Comprueba qué tasa y ruta se cotizaron en el momento de la consulta, sin depender solo de logs internos. No representa el pago ejecutado después.",
      "audit.card2.h": "Privacidad y cero custodia",
      "audit.card2.p": "Sin PII ni hashes de transacciones privadas; el recibo guarda solo la huella de la cotización y no sustituye un libro mayor ni un SPEI.",
      "audit.card3.h": "Verificación de recibos",
      "audit.card3.p": "Consulta cualquier recibo en <a href=\"https://x402.holatia.app\" target=\"_blank\" rel=\"noopener\"><code>https://x402.holatia.app/v1/audit/&lt;hash&gt;</code></a> (vía Nirium Audit Trail). Cotizar y rutear se pagan por llamada con x402/USDC.",
      "footer.fine": "TIA es un prototipo en testnet: compara y cotiza el corredor USD→MXN. No ejecuta pagos, no custodia fondos. Sin clientes de pago. Recibos en IPFS (Nirium Audit Trail), no anclados on-chain.",
      "demo.err.amount": "El monto debe estar entre 1 y 50,000 USD.",
      "demo.status.loading": "Consultando rutas…",
      "demo.status.live": "Comparación en vivo. TIA no ejecuta el pago.",
      "demo.status.bitso": "FX de referencia Bitso aplicado a los supuestos del modelo. No es una cotización ejecutable.",
      "demo.status.noFx": "Sin FX en vivo. Se muestran costos modelados; MXN puede ir vacío.",
      "demo.status.fail": "No se pudo consultar. Revisa la conexión e intenta de nuevo.",
      "demo.best": "Mejor estimación",
      "demo.cidPending": "Pendiente / no generado en esta demo",
      "demo.sigOnlyProd": "Solo en recibos anclados de producción",
      "demo.source.api200": "API TIA (respuesta 200)",
      "demo.source.402": "Estimación ilustrativa (la API respondió 402 Payment Required; x402 no cobrado en el navegador)",
      "demo.source.down": "Estimación ilustrativa (API no disponible)",
      "demo.disclaimer": "Estimación con supuestos publicados por opción; no es una cotización ejecutable. TIA no ejecuta el pago.",
      "route.bitso": "Bitso usd_mxn spot + retiro SPEI",
      "route.stablecoin": "USDC vía Stellar + off-ramp MXN",
      "route.spei": "Wire internacional → SPEI",
      "contrato.meta.title": "Contrato TIA en Stellar Mainnet",
      "contrato.h1": "Contrato TIA en Stellar Mainnet",
      "contrato.subtitle": "Interactúa con las 5 funciones principales del contrato de escrow en Stellar Mainnet.",
      "contrato.config": "Configuración actual:",
      "contrato.network": "Red:",
      "contrato.loading": "Cargando...",
      "contrato.notConfigured": "NO CONFIGURADO",
      "contrato.warnTitle": "Contract ID no configurado",
      "contrato.warnBody": "Agrega el Contract ID en la URL: <code>?contract=C...</code><br>O configura <code>CONFIG.contractId</code> en el código y redeploy.",
      "contrato.connect": "Conectar Wallet (Freighter/Varial)",
      "contrato.connected": "Wallet conectada:",
      "contrato.disconnect": "Desconectar",
      "contrato.backHome": "← Volver a holatia.app",
      "contrato.f1.p": "Activa un comerciante en el sistema. Solo el admin puede llamar esta función.",
      "contrato.f1.merchant": "Dirección del comerciante (G...)",
      "contrato.f1.active": "Activar (desmarcar para desactivar)",
      "contrato.f1.btn": "Ejecutar set_merchant_status",
      "contrato.f2.p": "Crea una reserva bloqueando USDC en el contrato. El sender firma la transacción.",
      "contrato.f2.receiver": "Dirección del receptor (G...)",
      "contrato.f2.merchant": "Dirección del comerciante (G...)",
      "contrato.f2.amount": "Monto USDC (ej: 0.10)",
      "contrato.f2.expiry": "Tiempo de expiración (segundos, 3600-2592000)",
      "contrato.f2.btn": "Ejecutar initialize_reservation",
      "contrato.f3.p": "Marca una reserva como verificada. Solo el admin o verifier puede llamarla. El caller NO puede ser el sender de la reserva.",
      "contrato.f3.id": "ID de la reserva",
      "contrato.f3.btn": "Ejecutar mark_verified",
      "contrato.f4.p": "Liquida una reserva verificada pagando al merchant (neto - 25 bps) y al treasury (25 bps). Requiere firma del merchant y del receiver.",
      "contrato.f4.id": "ID de la reserva",
      "contrato.f4.btn": "Ejecutar validate_cashout",
      "contrato.f5.p": "Abre una disputa en una reserva. El sender, admin o verifier pueden llamarla. Usa una segunda reserva para demostrar esta función.",
      "contrato.f5.id": "ID de la reserva",
      "contrato.f5.reason": "Razón (hash 32 bytes hex, 64 caracteres)",
      "contrato.f5.btn": "Ejecutar open_dispute",
      "contrato.extra.p": "<strong>Requiere recibo TIA registrado con <code>register_receipt</code> primero.</strong> No contada en las 5 funciones principales. Liquida con proof-of-payout verificable.",
      "contrato.extra.id": "ID de la reserva",
      "contrato.extra.hash": "Hash del recibo (32 bytes hex, 64 caracteres)",
      "contrato.extra.note": "<strong>Nota:</strong> /v1/route es x402-paid y un curl simple devuelve 402. Registrar recibos requiere backend setup.",
      "contrato.extra.btn": "Ejecutar settle_with_receipt"
    },
    en: {
      "meta.title": "TIA — USD→MXN route comparator with verifiable receipts (testnet prototype)",
      "meta.description": "USD→MXN route comparator with verifiable IPFS receipts. Testnet prototype. TIA compares and quotes; it does not execute or custody payments.",
      "meta.ogDescription": "Compare and quote USD→MXN routes. Verifiable IPFS receipts. Testnet prototype. Does not execute or custody payments.",
      "a11y.skip": "Skip to content",
      "a11y.brand": "TIA, home",
      "a11y.lang": "Language",
      "nav.menu": "Menu",
      "nav.how": "How it works",
      "nav.demo": "Live demo",
      "nav.audit": "IPFS audit",
      "nav.docs": "API docs",
      "nav.evidence": "View technical evidence",
      "hero.badge": "Testnet prototype · Verifiable IPFS receipts",
      "hero.h1": "USD→MXN route intelligence and verifiable receipts for cross-border fintechs.",
      "hero.lede": "An intelligence layer for fintechs, wallets, and payment agents: USD→MXN quoting, route comparison, and verifiable traceability. U.S.–Mexico corridor (~US$63.3B annually). <strong>TIA compares and quotes; it does not execute payments, custody funds, or replace SPEI.</strong>",
      "hero.ctaEvidence": "View technical evidence",
      "hero.ctaDemo": "Try a live comparison",
      "hero.metric1": "Market average cost (World Bank; not a TIA measurement)",
      "hero.metric2": "Reference FX: bid, ask, and spread",
      "hero.metric3": "Signed receipts (ed25519), not anchored on-chain",
      "problem.eyebrow": "The problem",
      "problem.h2": "Opaque spreads and no auditable trail",
      "problem.lead": "Corridor fintechs lose margin when the real cost sits in the exchange rate—not the visible fee—and there is no verifiable receipt for each decision. TIA is an intelligence layer on top of your existing rails: it does not replace your payment processor.",
      "problem.card1.h": "Opaque pricing",
      "problem.card1.p": "Mixed fees and spreads make it hard to know what a USD→MXN transfer truly costs.",
      "problem.card2.h": "No quote audit trail",
      "problem.card2.p": "When compliance asks “which FX rate did we decide on?”, there is no public hash to show.",
      "problem.card3.h": "Unnecessary regulatory friction",
      "problem.card3.p": "Integrating a rail that custodies funds implies licenses. TIA never touches the money.",
      "how.eyebrow": "How it works",
      "how.h2": "Four steps. You execute the payment.",
      "how.lead": "The flow ends in a signal and a receipt. Settlement happens on the fintech’s rails, not in TIA.",
      "how.s1.h": "Quote",
      "how.s1.p": "Bitso reference USD/MXN FX: bid, ask, and spread.",
      "how.s2.h": "Compare routes",
      "how.s2.p": "Cost and timing estimates across rails and off-ramps (SPEI / stablecoins). Not an executable quote.",
      "how.s3.h": "Decide",
      "how.s3.p": "Clear signals so treasury executes when it chooses, on your own rails.",
      "how.s4.h": "Audit",
      "how.s4.p": "ed25519-signed receipt anchored on IPFS. Header <code>X-TIA-Audit-Hash</code>. Verifiable at <code>/v1/audit/&lt;hash&gt;</code>.",
      "demo.eyebrow": "Live demo",
      "demo.h2": "Compare USD→MXN routes",
      "demo.lead": "Reference amount: US$412 (Banxico average remittance). Compare rails against the reported corridor average cost (~4.54%, World Bank; ~US$63.3B annually). Per-route figures are TIA model assumptions. If the API charges x402, you will see an illustrative estimate — not an executed payment.",
      "demo.amountLabel": "Amount in USD",
      "demo.submit": "Compare USD→MXN routes",
      "demo.th.rail": "Rail",
      "demo.th.mxn": "Estimated MXN",
      "demo.th.cost": "Cost",
      "demo.th.time": "Time",
      "demo.receipt.h": "Verifiable receipt",
      "demo.receipt.rate": "USD/MXN rate",
      "demo.receipt.ts": "Timestamp",
      "demo.receipt.cid": "IPFS CID",
      "demo.receipt.sig": "ed25519 signature",
      "demo.receipt.hash": "Audit hash",
      "demo.receipt.verify": "Verify at /v1/audit",
      "demo.receipt.privacy": "Privacy by design: this receipt stores no PII or private transaction hashes—only the cryptographic fingerprint of the quote. It lives on IPFS (Nirium Audit Trail), not on-chain, and does not replace a ledger or SPEI.",
      "audit.eyebrow": "Audit and compliance",
      "audit.h2": "Verifiable backup for every quoted FX rate",
      "audit.lead": "Support your fintech in customer clarifications or internal reviews. Each call to <code>/v1/quote</code> and <code>/v1/route</code> returns an ed25519-signed receipt anchored on IPFS (Nirium Audit Trail) so you can prove which quote existed and when—without storing PII or payment hashes, and without an on-chain anchor.",
      "audit.card1.h": "Dispute support",
      "audit.card1.p": "Show which rate and route were quoted at query time without relying only on internal logs. It does not represent the payment executed afterward.",
      "audit.card2.h": "Privacy and zero custody",
      "audit.card2.p": "No PII or private transaction hashes; the receipt keeps only the quote fingerprint and does not replace a ledger or SPEI.",
      "audit.card3.h": "Receipt verification",
      "audit.card3.p": "Look up any receipt at <a href=\"https://x402.holatia.app\" target=\"_blank\" rel=\"noopener\"><code>https://x402.holatia.app/v1/audit/&lt;hash&gt;</code></a> (via Nirium Audit Trail). Quoting and routing are paid per call with x402/USDC.",
      "footer.fine": "TIA is a testnet prototype: it compares and quotes the USD→MXN corridor. It does not execute payments or custody funds. No paying customers. Receipts on IPFS (Nirium Audit Trail), not anchored on-chain.",
      "demo.err.amount": "Amount must be between 1 and 50,000 USD.",
      "demo.status.loading": "Fetching routes…",
      "demo.status.live": "Live comparison. TIA does not execute the payment.",
      "demo.status.bitso": "Bitso reference FX applied to model assumptions. Not an executable quote.",
      "demo.status.noFx": "No live FX. Modeled costs shown; MXN may be empty.",
      "demo.status.fail": "Could not fetch. Check your connection and try again.",
      "demo.best": "Best estimate",
      "demo.cidPending": "Pending / not generated in this demo",
      "demo.sigOnlyProd": "Only on production-anchored receipts",
      "demo.source.api200": "TIA API (200 response)",
      "demo.source.402": "Illustrative estimate (API returned 402 Payment Required; x402 not charged in the browser)",
      "demo.source.down": "Illustrative estimate (API unavailable)",
      "demo.disclaimer": "Estimate with published per-option assumptions; not an executable quote. TIA does not execute the payment.",
      "route.bitso": "Bitso usd_mxn spot + SPEI withdrawal",
      "route.stablecoin": "USDC via Stellar + MXN off-ramp",
      "route.spei": "International wire → SPEI",
      "contrato.meta.title": "TIA contract on Stellar Mainnet",
      "contrato.h1": "TIA contract on Stellar Mainnet",
      "contrato.subtitle": "Interact with the five main functions of the escrow contract on Stellar Mainnet.",
      "contrato.config": "Current configuration:",
      "contrato.network": "Network:",
      "contrato.loading": "Loading...",
      "contrato.notConfigured": "NOT CONFIGURED",
      "contrato.warnTitle": "Contract ID not configured",
      "contrato.warnBody": "Add the Contract ID in the URL: <code>?contract=C...</code><br>Or set <code>CONFIG.contractId</code> in the code and redeploy.",
      "contrato.connect": "Connect wallet (Freighter/Varial)",
      "contrato.connected": "Wallet connected:",
      "contrato.disconnect": "Disconnect",
      "contrato.backHome": "← Back to holatia.app",
      "contrato.f1.p": "Activates a merchant in the system. Only the admin can call this function.",
      "contrato.f1.merchant": "Merchant address (G...)",
      "contrato.f1.active": "Activate (uncheck to deactivate)",
      "contrato.f1.btn": "Run set_merchant_status",
      "contrato.f2.p": "Creates a reservation by locking USDC in the contract. The sender signs the transaction.",
      "contrato.f2.receiver": "Receiver address (G...)",
      "contrato.f2.merchant": "Merchant address (G...)",
      "contrato.f2.amount": "USDC amount (e.g. 0.10)",
      "contrato.f2.expiry": "Expiry time (seconds, 3600-2592000)",
      "contrato.f2.btn": "Run initialize_reservation",
      "contrato.f3.p": "Marks a reservation as verified. Only the admin or verifier can call it. The caller must NOT be the reservation sender.",
      "contrato.f3.id": "Reservation ID",
      "contrato.f3.btn": "Run mark_verified",
      "contrato.f4.p": "Settles a verified reservation paying the merchant (net − 25 bps) and treasury (25 bps). Requires merchant and receiver signatures.",
      "contrato.f4.id": "Reservation ID",
      "contrato.f4.btn": "Run validate_cashout",
      "contrato.f5.p": "Opens a dispute on a reservation. Sender, admin, or verifier may call it. Use a second reservation to demonstrate this function.",
      "contrato.f5.id": "Reservation ID",
      "contrato.f5.reason": "Reason (32-byte hex hash, 64 characters)",
      "contrato.f5.btn": "Run open_dispute",
      "contrato.extra.p": "<strong>Requires a TIA receipt registered with <code>register_receipt</code> first.</strong> Not counted among the five main functions. Settles with a verifiable proof-of-payout.",
      "contrato.extra.id": "Reservation ID",
      "contrato.extra.hash": "Receipt hash (32-byte hex, 64 characters)",
      "contrato.extra.note": "<strong>Note:</strong> /v1/route is x402-paid and a plain curl returns 402. Registering receipts requires backend setup.",
      "contrato.extra.btn": "Run settle_with_receipt"
    }
  };

  function normalize(lang) {
    if (!lang) return null;
    var base = String(lang).toLowerCase().split("-")[0];
    return SUPPORTED[base] ? base : null;
  }

  function readStored() {
    try {
      return normalize(localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      return null;
    }
  }

  function writeStored(lang) {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch (e) { /* ignore */ }
  }

  function getLang() {
    return readStored() || "es";
  }

  function t(key, lang) {
    var L = lang || getLang();
    var pack = dict[L] || dict.es;
    if (pack[key] != null) return pack[key];
    if (dict.es[key] != null) return dict.es[key];
    return key;
  }

  function pageTitleKey() {
    var body = document.body;
    if (body && body.getAttribute("data-i18n-title")) {
      return body.getAttribute("data-i18n-title");
    }
    return "meta.title";
  }

  function applyMeta(lang) {
    document.documentElement.lang = lang;
    var titleKey = pageTitleKey();
    document.title = t(titleKey, lang);
    var desc = document.querySelector('meta[name="description"]');
    if (desc && titleKey === "meta.title") {
      desc.setAttribute("content", t("meta.description", lang));
    }
    var ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle && titleKey === "meta.title") {
      ogTitle.setAttribute("content", t("meta.title", lang));
    }
    var ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc && titleKey === "meta.title") {
      ogDesc.setAttribute("content", t("meta.ogDescription", lang));
    }
    var ogLocale = document.querySelector('meta[property="og:locale"]');
    if (ogLocale) ogLocale.setAttribute("content", lang === "en" ? "en_US" : "es_MX");
    var twTitle = document.querySelector('meta[name="twitter:title"]');
    if (twTitle && titleKey === "meta.title") {
      twTitle.setAttribute("content", t("meta.title", lang));
    }
    var twDesc = document.querySelector('meta[name="twitter:description"]');
    if (twDesc && titleKey === "meta.title") {
      twDesc.setAttribute("content", t("meta.ogDescription", lang));
    }
  }

  function applyDom(lang) {
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      if (!key) return;
      var mode = el.getAttribute("data-i18n-mode") || "html";
      var value = t(key, lang);
      if (mode === "text") el.textContent = value;
      else el.innerHTML = value;
    });
    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-aria");
      if (key) el.setAttribute("aria-label", t(key, lang));
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      if (key) el.setAttribute("placeholder", t(key, lang));
    });
  }

  function syncToggle(lang) {
    document.querySelectorAll("[data-lang-option]").forEach(function (btn) {
      var active = btn.getAttribute("data-lang-option") === lang;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
    });
    var group = document.querySelector(".lang-toggle");
    if (group) group.setAttribute("aria-label", t("a11y.lang", lang));
  }

  function setLang(lang, opts) {
    var next = normalize(lang) || "es";
    writeStored(next);
    applyMeta(next);
    applyDom(next);
    syncToggle(next);
    if (!opts || opts.dispatch !== false) {
      try {
        document.dispatchEvent(new CustomEvent("tia:langchange", { detail: { lang: next } }));
      } catch (e) { /* ignore */ }
    }
    return next;
  }

  function initToggle() {
    document.querySelectorAll("[data-lang-option]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setLang(btn.getAttribute("data-lang-option"));
      });
    });
  }

  function boot() {
    initToggle();
    setLang(getLang(), { dispatch: true });
  }

  global.TiaI18n = {
    STORAGE_KEY: STORAGE_KEY,
    t: t,
    getLang: getLang,
    setLang: setLang,
    boot: boot,
    dict: dict
  };
})(typeof window !== "undefined" ? window : this);
