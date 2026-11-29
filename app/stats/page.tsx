export const dynamic = "force-dynamic";
import Link from "next/link";
import { statsBuckets } from "@/lib/queries";
import { hours } from "@/lib/format";

type Row = { game: { id: number; name: string }; minutes: number };

function Column({ title, rows }: { title: string; rows: Row[] }) {
  const total = rows.reduce((n, r) => n + r.minutes, 0);
  return (
    <section className="flex-1">
      <h2 className="text-xs uppercase tracking-widest text-neutral-500">{title}</h2>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{hours(total)}</p>
      <ul className="mt-3 divide-y divide-neutral-800 text-sm">
        {rows.map((r) => (
          <li key={r.game.id} className="flex justify-between py-1.5">
            <Link href={`/games/${r.game.id}`} className="truncate pr-2 hover:underline">{r.game.name}</Link>
            <span className="tabular-nums text-neutral-400">{hours(r.minutes)}</span>
          </li>
        ))}
        {rows.length === 0 ? <li className="py-2 text-neutral-600">none</li> : null}
      </ul>
    </section>
  );
}

export default async function Stats() {
  const { week, month } = await statsBuckets();
  return (
    <main className="mx-auto max-w-5xl p-6">
      <header className="mb-8 flex items-baseline justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">Stats</h1>
        <Link href="/" className="text-sm text-neutral-400">Home</Link>
      </header>
      <div className="flex flex-col gap-10 md:flex-row md:gap-12">
        <Column title="This week" rows={week} />
        <Column title="This month" rows={month} />
      </div>
    </main>
  );
}
