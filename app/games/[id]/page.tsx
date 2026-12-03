export const dynamic = "force-dynamic";
import Link from "next/link";
import { notFound } from "next/navigation";
import { gameDetail } from "@/lib/queries";
import { hours, when } from "@/lib/format";

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await gameDetail(Number(id));
  if (!detail) notFound();
  const { game, sessions, playedMinutes, lifetimeMinutes, weeks } = detail;
  const peak = Math.max(...weeks.map((w) => w.minutes), 1);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-6">
      <header>
        <Link href="/library" className="text-sm text-neutral-400">← Library</Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{game.name}</h1>
        <p className="mt-2 text-5xl font-semibold tabular-nums">{hours(playedMinutes)}</p>
        {!game.isManual && lifetimeMinutes > 0 ? (
          <p className="text-sm text-neutral-500">{hours(lifetimeMinutes)} lifetime on Steam</p>
        ) : null}
        {game.isManual ? <ManualToggle id={game.id} open={sessions.some((s) => s.endedAt === null)} /> : null}
      </header>

      <section>
        <h2 className="text-xs uppercase tracking-widest text-neutral-500">Last 12 weeks</h2>
        <div className="mt-3 flex h-32 items-end gap-1">
          {weeks.map((w) => (
            <div key={w.label} className="flex flex-1 flex-col items-center gap-1">
              <div
                className="w-full rounded-sm bg-neutral-600"
                style={{ height: `${Math.max(2, (w.minutes / peak) * 100)}%` }}
                title={`${w.label}: ${hours(w.minutes)}`}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-neutral-600">
          <span>{weeks[0].label}</span>
          <span>{weeks[weeks.length - 1].label}</span>
        </div>
      </section>

      <section>
        <h2 className="text-xs uppercase tracking-widest text-neutral-500">Sessions</h2>
        {sessions.length === 0 ? (
          <p className="mt-3 text-neutral-500">No sessions recorded.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-neutral-500">
              <tr><th className="py-1">Start</th><th>End</th><th className="text-right">Time</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-800">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="py-2">{when(s.startedAt)}</td>
                  <td className="text-neutral-400">{s.endedAt ? when(s.endedAt) : "open"}</td>
                  <td className="text-right tabular-nums">{hours(s.minutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

function ManualToggle({ id, open }: { id: number; open: boolean }) {
  return (
    <form action={`/api/manual/${id}/${open ? "stop" : "start"}?redirect=/games/${id}`} method="post" className="mt-4">
      <button
        className={
          open
            ? "rounded border border-neutral-600 px-4 py-2 text-sm"
            : "rounded bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-900"
        }
      >
        {open ? "Stop playing" : "Start playing"}
      </button>
    </form>
  );
}
