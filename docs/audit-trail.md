# Audit trail de TIA (testnet)

Cada respuesta exitosa de `GET /v1/quote`, `GET /v1/route` y `POST /v1/alert` puede anclar en Nirium **solo un hash**. El servidor no manda IP, `X-TIA-Agent`, cuentas de pagadores, `webhookUrl`, `txHash` ni el body. Viene apagado: `AUDIT_ENABLED` tiene que ser `true`.

El nodo de testnet es `https://nirium-agent.fly.dev`. La red la decide ese nodo; TIA no manda un campo `network`. Si `AUDIT_URL` dice `mainnet` y `STELLAR_NETWORK` no es `mainnet`/`pubnet` (o al revés), el anclaje se desactiva.

## Qué se hashea

El header `X-TIA-Audit-Hash` es `sha-256:<hex>` del JSON canónico (llaves ordenadas, sin espacios) de este sobre:

```json
{
  "v": "tia-audit-v1",
  "endpoint": "GET /v1/quote",
  "status": 200,
  "generatedAt": "<body.generatedAt o la hora del servidor>",
  "source": "<body.source, si viene>",
  "network": "stellar:testnet",
  "bodySha256": "<sha256 del body de la respuesta>",
  "mode": "paid"
}
```

`mode` es `free` cuando la llamada salió del cupo Merktop (`res.locals.merktopFree`) y `paid` en el resto. Ese campo va dentro del sobre hasheado y en el registro local de Upstash. No se manda a Nirium en claro.

`bodySha256` cubre el body JSON de la respuesta. En quote y route es el body completo (datos de mercado; el `amount` de route queda adentro del hash, no como campo suelto). En `POST /v1/alert` se quita `webhookUrl` antes de hashear. El hash no se puede revertir en la práctica, pero un valor de baja entropía (por ejemplo `amount=100`) sí se puede adivinar: por eso el sobre incluye `generatedAt` y el hash del body completo, con la tasa en vivo, y no campos sueltos.

El POST al nodo es uno por llamada, a `${AUDIT_URL}/api/audit/log`:

```json
{ "hash": "sha-256:<hex>", "tag": "tia-quote", "agent": { "key": "G…", "signature": "<base64>", "id": "tia-api" } }
```

No va `txHash`, `record` ni `mode`. El tag es `tia-quote`, `tia-route` o `tia-alert`, el mismo para una llamada del cupo Merktop y una pagada del mismo endpoint. La firma es ed25519 sobre el texto utf8 `nirium-audit-v1:<hex>`, con `<hex>` en minúsculas y **sin** el prefijo `sha-256:`. `AUDIT_SIGNER_SECRET` es una cuenta nueva, solo para firmar. Si falta, no es una llave válida, o es la misma cuenta que `STELLAR_PAY_TO`, la auditoría se desactiva y no se ancla.

## Cómo lo verifica un cliente

1. Recalcular `bodySha256` con el body recibido (en alertas, sin `webhookUrl`) y armar el mismo sobre.
2. Comparar `sha-256:` + sha256 del sobre con `X-TIA-Audit-Hash`.
3. `GET /v1/audit/<hash>` (acepta el hex pelado o con prefijo). No se cobra y no gasta cupo Merktop. Responde `cid`, `gatewayUrl`, `anchoredAt`, `attestedBy` y `signatureStatement` (`nirium-audit-v1:<hex>`). Si todavía no está el CID, `404` con `status: "pending"` o `"unknown"`.
4. Bajar el documento de `gatewayUrl` (si no vino, `https://gateway.pinata.cloud/ipfs/<cid>`).
5. Comprobar `content_sha256 === <hex>` y que el documento no traiga `record` ni `txHash`.
6. Validar la firma:

```ts
Keypair.fromPublicKey(doc.agent.key).verify(
  Buffer.from("nirium-audit-v1:" + hex),
  Buffer.from(doc.agent.signature, "base64")
);
```

`npx nirium-cli verify <cid>` (nirium-cli ≤ 2.0.1) marca MISMATCH e INVALID en modo solo hash ([nirium#139](https://github.com/nirium-protocol/nirium/issues/139)). No lo uses como prueba hasta que se publique ese fix. El smoke `npm run smoke:audit -- --anchor` usa la verificación manual de arriba y se niega a correr si `AUDIT_URL` contiene `mainnet`.

## Rate limit

El nodo permite 20 anclajes por minuto por huella anónima (IP + User-Agent + Accept-Language + Accept-Encoding). Si se pasa, responde HTTP 429 con `{ "retryAfter": 60 }` (segundos). TIA no reintenta ese 429 en la misma llamada: guarda un backoff y descarta el anclaje. `X-RateLimit-Remaining: 0` también frena el siguiente. Además hay un tope propio, `AUDIT_MAX_PER_MIN` (default 15), por debajo del límite del nodo.

Los CID que sí se anclan quedan en el documento público del gateway y son permanentes. TIA guarda la relación hash → CID 90 días en Upstash (`audit:cid:<hex>`) para `GET /v1/audit/:hash`.

## Recibo de decisión de una disputa (`resolve_dispute`)

La cadena ya dice a dónde fue el dinero: el evento `dispute_resolved_merchant` o `dispute_resolved_refund`. Lo que no guarda es por qué: el motivo escrito de la decisión, la evidencia que se revisó y el documento detrás del `reason_hash` de `open_dispute`. El script `backend/scripts/dispute-receipt.ts` arma un registro que liga esos hashes a las dos transacciones, lo firma con `TIA_RECEIPT_SECRET` (la misma llave de los recibos de quotes) y ancla en Nirium **solo el hash**.

```bash
cd backend
STELLAR_CONTRACT_ID=C… TIA_RECEIPT_SECRET=S… npx tsx scripts/dispute-receipt.ts \
  --resolve-tx <hash de resolve_dispute> \
  --open-tx <hash de open_dispute> --reason-file motivo.pdf \
  --rationale-file decision.md --evidence foto1.jpg --evidence chat.pdf \
  --out recibo-disputa.json
```

- El resultado (reembolso o liberación, monto, fee, a quién) sale del evento del contrato, no de lo que escriba quien corre el script. Si la tx no trae un `dispute_resolved_*` de `STELLAR_CONTRACT_ID`, se niega.
- Si `--reason-file` no da el mismo sha256 que el `reason_hash` guardado por `open_dispute`, se niega. Si coincide, el registro dice `reasonDocumentMatches: true`.
- Los archivos se hashean en local y nunca se suben. El registro solo lleva direcciones y montos que ya son públicos en la cadena, más hashes. No pongas nombres, teléfonos ni datos personales en ningún campo.
- El registro completo queda en `--out`, con TIA. Se le puede dar a las partes de la disputa; cualquiera lo verifica con `npx nirium-cli verify <cid> --hash <sha256 del JSON canónico>`.
- `--dry-run` arma el registro sin firmar ni anclar.
- La red sale de `STELLAR_NETWORK` / `NIRIUM_NETWORK` (testnet si no hay ninguna; `mainnet` o `pubnet` para mainnet). Si las dos no coinciden, se niega, igual que el audit trail de las quotes. En mainnet lee del RPC `https://rpc.lightsail.network` (o `STELLAR_RPC_URL`), ancla en el nodo de mainnet de Nirium y el registro dice `network: "stellar:pubnet"`.
- No toca la API ni el flujo de la remesa: es un paso manual del admin. Córrelo poco después de cerrar la disputa, porque el RPC público guarda las transacciones unos 7 días.

Probado el 2-dic-2026 en testnet con una copia de `v0_d1` desplegada con llaves desechables (`CAU7HWY5AK4DVRX5LJRCWB7VLFOGVANVSRMDUQ43G2DNDFPKOUJ6T2Q4`): un reembolso (`resolve_dispute` `8ab7b09b…c1cc`) y una liberación al comercio (`a021ac84…0bed`, fee 25000 de 10000000). El de la liberación quedó anclado como `QmNeXFfTBomQbS9Pu1THw2dnwGz8DZJdCZ6HNKPU6ukQbx` (firmado con una llave de prueba, no con la de TIA); `nirium-cli verify` dio CID MATCH y SIGNATURE VALID.

## Recibo de cash-out (`validate_cashout` o `settle_with_receipt`)

La cadena muestra que el escrow le pagó al comercio en USDC (`rsv_cashed` o `rsv_settled_rcpt`). No muestra lo que le importa a la familia que recibe: cuántos pesos le dieron en efectivo, a qué tipo de cambio y contra qué cotización de TIA. El script `backend/scripts/cashout-receipt.ts` (`npm run receipt:cashout`) liga esos datos a la tx exacta del cash-out, firma con `TIA_RECEIPT_SECRET` y ancla solo el hash.

```bash
cd backend
STELLAR_CONTRACT_ID=C… TIA_RECEIPT_SECRET=S… npx tsx scripts/cashout-receipt.ts \
  --cashout-tx <hash del cash-out> \
  --quote-file quote.json --mxn-delivered 1820 \
  --proof ticket.jpg --out recibo-cashout.json
```

- Comercio, monto, fee y neto salen del evento del contrato. Si la tx no trae `rsv_cashed` ni `rsv_settled_rcpt` de `STELLAR_CONTRACT_ID`, se niega. Con `settle_with_receipt` también queda el `receipt_hash` que consumió el contrato.
- `--quote-file` es el body de `/v1/quote` que vio quien mandó, guardado como JSON. Su sha256 canónico (`quoteBodySha256`) es el mismo `bodySha256` del sobre de auditoría de esa quote, así que el recibo apunta a la cotización anclada. Rechaza un body de `/v1/quote/mock`. Sin quote guardada se puede pasar `--rate`.
- `expectedMxn` es USDC × tipo de cambio, redondeado a centavos con aritmética entera. `mxnDelivered` es lo que el comercio reportó y el registro lo dice (`mxnDeliveredSource: "merchant-reported-to-tia"`). `differenceMxn` negativo quiere decir que recibieron menos de lo cotizado.
- La foto del ticket (`--proof`) se hashea en local y no se sube. Sin datos personales.

Probado el 2-dic-2026 en el mismo contrato de prueba: `validate_cashout` `35d6a316…7314` (reserva 3, 100 con fee 2.5). El token de esa copia es el SAC de XLM nativo, también de 7 decimales, así que en la prueba el campo `usdc` muestra XLM. La quote fue un body de ejemplo con tipo de cambio 18.30, no una quote real de TIA. Para que el CLI firmara una sola autorización, receptor y comercio fueron la misma llave. El recibo quedó anclado como `Qmbxy79TVCqjFvwU8j4QD9U2ehmgft7pZSmESCCkv1PjHz` (llave de prueba) y `nirium-cli verify --hash` dio CID, HASH y firma válidos. `settle_with_receipt` está cubierto solo con tests unitarios.

### En mainnet

El contrato de mainnet de `docs/mainnet.md` (`CAWNJUYUPUJHI7ABJ2US7J4B4FLQ7AJLXMNMNC3HC5NWZTY4GVWR3L5T`) responde `version()` = `v0_d1` (consultado el 2-dic-2026), el mismo código con el que se probaron los dos scripts. Con `STELLAR_NETWORK=mainnet NIRIUM_NETWORK=mainnet`, `cashout-receipt.ts --dry-run` sobre su `validate_cashout` del 27-nov (`7184fe9f…97af`) leyó la reserva 0, 0.1000000 USDC, fee 2500 y neto 997500. En mainnet no se firmó ni se ancló nada en esta prueba. `dispute-receipt.ts` sobre su `open_dispute` (`5f56a470…ba50`) se niega, como debe, porque esa tx no resuelve nada. Los dos usan `TIA_RECEIPT_SECRET`: en mainnet es la llave de recibos de producción, la misma que firma las quotes.

## Recibos automáticos de cada paso (`/receipts`)

Los dos scripts de arriba son a mano. Para que **cada remesa** deje sus recibos sin que nadie corra nada, el backend tiene un servicio (`src/services/remittanceReceipts.ts`) que junta las dos mitades de cada paso:

| Paso | Lo que pone la cadena (evento) | Lo que pone TIA (contexto, solo hashes y montos) | Registro |
| --- | --- | --- | --- |
| Verificación (`mark_verified`) | `rsv_verified`: reserva y quién verificó | qué revisiones se hicieron (`phone_otp`, `id_document`…) y el sha256 de la evidencia de cada una | `tia-verification-v1` |
| Cash-out (`validate_cashout` / `settle_with_receipt`) | `rsv_cashed` / `rsv_settled_rcpt` | body de `/v1/quote` (o `rate`), pesos entregados, sha256 del ticket | `tia-cashout-v1` |
| Disputa (`resolve_dispute`) | `dispute_resolved_*` y su `rsv_disputed` | sha256 del motivo, de la decisión escrita y de la evidencia | `tia-dispute-decision-v1` |

Cómo funciona:

- `GET|POST /receipts/scan` (Bearer `CRON_SECRET` o `TIA_MANUAL_OVERRIDE_SECRET`) lee los eventos nuevos del contrato con `getEvents` desde el último cursor guardado en el KV. Guarda los que importan y emite los recibos que ya tienen contexto.
- `POST /receipts/context` (Bearer `TIA_MANUAL_OVERRIDE_SECRET` o `BOT_INTERNAL_SECRET`) lo manda el backend de TIA (bot o admin) después de cada paso, de servidor a servidor. Nunca desde el navegador: el secreto quedaría expuesto (el backend tiene CORS abierto) y el cliente elegiría los montos que TIA firma. Una vez guardado, el contexto no se cambia; para reemplazarlo hay que mandar `replace: true`. Guarda el contexto, lee la cadena en ese momento y, si el evento ya está, devuelve el recibo en la misma respuesta (`status: "issued"`). Si no, queda `waiting-for-event` y sale en el siguiente scan. El orden no importa.
- `GET /receipts/:reservationId` es público: hash, firma, firmante y CID de cada recibo de esa reserva. El registro completo solo se muestra con `REMITTANCE_RECEIPTS_PUBLIC=true`. Si no, se queda en el KV de TIA y se le da a quien lo necesite.
- Un recibo por reserva y paso: no se vuelve a emitir ni se cambia el contexto después de emitido. Si el anclaje falla, se reintenta en el siguiente scan.
- Firma con `TIA_RECEIPT_SECRET`, nunca con una llave de Nirium. Nirium solo recibe el hash. El contexto se valida: hashes de 64 hex, nombres de revisión `[a-z0-9_-]` (sin nombres ni datos personales), pesos como `1820` o `1820.50`.

Ejemplo de contexto:

```bash
curl -X POST https://<backend>/receipts/context \
  -H "Authorization: Bearer $TIA_MANUAL_OVERRIDE_SECRET" -H "Content-Type: application/json" \
  -d '{"step":"cashout","reservationId":"3","quote":{...body de /v1/quote...},"mxnDelivered":"1820","proofSha256":["<sha256 del ticket>"]}'
```

Variables: `REMITTANCE_RECEIPTS=true` lo prende (sin eso todo responde 503). En mainnet, además de `STELLAR_NETWORK` / `NIRIUM_NETWORK`, firmar y anclar exige `REMITTANCE_RECEIPTS_ALLOW_MAINNET=true` en la API y `--confirm-mainnet` en los scripts; sin eso solo lee. Esto es la API HTTP del Audit Trail de Nirium (solo el hash), no `register_receipt` del escrow, que sigue siendo solo testnet. `REMITTANCE_RECEIPTS_PUBLIC` se queda apagado: el registro completo es privado y lo público es hash, firma, firmante y CID. `GET /receipts/:id` tiene su propio límite por IP (`RATE_LIMIT_RECEIPTS_MAX`, 30 por ventana). Usa `STELLAR_CONTRACT_ID`, `TIA_RECEIPT_SECRET`, `STELLAR_NETWORK` / `NIRIUM_NETWORK` y el KV de Upstash que ya usa el backend. `REMITTANCE_RECEIPTS_START_LEDGER` (opcional) fija desde qué ledger leer la primera vez; si no, empieza en el más viejo que guarda el RPC (unos 7 días). Para el scan periódico sirve un Vercel Cron diario a `/receipts/scan` (manda `CRON_SECRET` solo) o el mismo programador que hoy llama `/v1/alert/check`. Como `/receipts/context` ya lee la cadena, el cron solo recoge lo que llegó en desorden.

Probado el 2-dic-2026 contra el RPC real de testnet y el contrato de prueba `CAU7HWY5…T2Q4`, con KV en memoria y una llave desechable: el scan leyó 12 eventos, guardó 7 y emitió 5 recibos (2 disputas, 2 verificaciones, 1 cash-out). Tres revisados con `nirium-cli verify --hash`, CID, HASH y firma válidos: verificación `QmV5nzd8m1X39YuvTqVdfvWTJBnXBjhMwGLRWVCdXNPoX5`, cash-out `QmY6R2FCmDvnHToYLmQkwokmzVwdKeN5YATuZ3mXCbrxtN` y disputa `QmdCWxgiqYM8SWL2YD5Ab7qDX9R5oZwgVzouXAJZYJRket`. En mainnet, solo lectura sobre `CAWNJUYU…`: el scan encontró el `mark_verified` y el cash-out de la reserva 0 y la disputa abierta de la reserva 1, y los dejó esperando contexto. No firmó ni ancló nada.

Dos cosas que salieron en la prueba: cada `getEvents` del RPC público revisa unos 10,000 ledgers, así que una página vacía no quiere decir que se acabó (el scan sigue el cursor hasta el último ledger); y el RPC actual ya no manda `inSuccessfulContractCall`, solo devuelve eventos de llamadas exitosas.
