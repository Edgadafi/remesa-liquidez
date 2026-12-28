/** Utilidades de fecha en America/Mexico_City. */

const TZ = "America/Mexico_City";

/** YYYY-MM-DD en zona Mexico City. */
export function mexicoCityDate(d = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const day = parts.find((p) => p.type === "day")!.value;
  return `${y}-${m}-${day}`;
}

/** Día de la semana 0=domingo … 6=sábado en Mexico City. */
export function mexicoCityWeekday(dateStr: string): number {
  // Mediodía local evita bordes de DST al parsear solo la fecha.
  const probe = new Date(`${dateStr}T12:00:00-06:00`);
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
  }).format(probe);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[wd] ?? probe.getUTCDay();
}

/** Lookback: 72 h los lunes, 24 h el resto. */
export function defaultLookbackHours(dateStr: string): number {
  return mexicoCityWeekday(dateStr) === 1 ? 72 : 24;
}

export function formatMxDate(dateStr: string): string {
  const probe = new Date(`${dateStr}T12:00:00-06:00`);
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(probe);
}
