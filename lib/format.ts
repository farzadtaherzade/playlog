export function hours(minutes: number): string {
  const h = minutes / 60;
  return h >= 10 ? `${Math.round(h)}h` : `${h.toFixed(1)}h`;
}

export function when(d: Date | null | undefined): string {
  if (!d) return "never";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: process.env.TZ || "UTC",
    dateStyle: "medium", timeStyle: "short",
  }).format(d);
}
