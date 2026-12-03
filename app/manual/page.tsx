export const dynamic = "force-dynamic";
import Link from "next/link";
import { db } from "@/lib/db";
import { hours } from "@/lib/format";

export default async function Manual() {
  const [games, played, open] = await Promise.all([
    db.game.findMany({ where: { isManual: true }, orderBy: { name: "asc" } }),
    db.playSession.groupBy({ by: ["gameId"], _sum: { minutes: true } }),
    db.playSession.findMany({ where: { endedAt: null, source: "manual" } }),
  ]);
  const openIds = new Set(open.map((s) => s.gameId));
  const totals = new Map(played.map((p) => [p.gameId, p._sum.minutes ?? 0]));

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-8 p-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">Manual games</h1>
        <Link href="/" className="text-sm text-neutral-400">Home</Link>
      </header>

      <form action="/api/manual-add" method="post" className="flex gap-2">
        <input
          name="name"
          required
          placeholder="Game name"
          className="flex-1 rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-neutral-100 outline-none focus:border-neutral-400"
        />
        <button className="rounded bg-neutral-100 px-4 py-2 font-medium text-neutral-900">Add</button>
      </form>

      <ul className="divide-y divide-neutral-800">
        {games.map((g) => (
          <li key={g.id} className="flex items-center justify-between py-3">
            <Link href={`/games/${g.id}`} className="hover:underline">{g.name}</Link>
            <div className="flex items-center gap-4">
              <span className="tabular-nums text-sm text-neutral-400">{hours(totals.get(g.id) ?? 0)}</span>
              <form action={`/api/manual/${g.id}/${openIds.has(g.id) ? "stop" : "start"}?redirect=/manual`} method="post">
                <button
                  className={
                    openIds.has(g.id)
                      ? "rounded border border-neutral-600 px-3 py-1 text-sm"
                      : "rounded bg-neutral-100 px-3 py-1 text-sm font-medium text-neutral-900"
                  }
                >
                  {openIds.has(g.id) ? "Stop" : "Start"}
                </button>
              </form>
            </div>
          </li>
        ))}
        {games.length === 0 ? <li className="py-3 text-neutral-500">Nothing added yet.</li> : null}
      </ul>
    </main>
  );
}
