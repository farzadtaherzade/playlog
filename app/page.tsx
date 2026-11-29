export const dynamic = "force-dynamic";
import Link from "next/link";
import { heartbeat, thisWeek, openManualSession } from "@/lib/queries";
import { hours, when } from "@/lib/format";

const STALE_MS = 20 * 60_000;

export default async function Dashboard() {
  const [hb, week, manual] = await Promise.all([heartbeat(), thisWeek(), openManualSession()]);
  const stale = !hb ? true : Date.now() - hb.lastSeenAt.getTime() > STALE_MS;

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-10 p-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">Playlog</h1>
        <nav className="flex gap-4 text-sm text-neutral-400">
          <Link href="/library">Library</Link>
          <Link href="/stats">Stats</Link>
          <Link href="/manual">Manual</Link>
        </nav>
      </header>

      <section className="rounded-lg border border-neutral-800 p-5">
        <p className="text-xs uppercase tracking-widest text-neutral-500">Now playing</p>
        {manual ? (
          <p className="mt-2 text-2xl font-medium">{manual.game.name} <span className="text-sm text-neutral-500">manual</span></p>
        ) : hb?.currentGameId ? (
          <p className="mt-2 text-2xl font-medium">Steam app {hb.currentGameId}</p>
        ) : (
          <p className="mt-2 text-neutral-500">Nothing right now.</p>
        )}
        <p className={`mt-2 text-xs ${stale ? "text-amber-400" : "text-neutral-500"}`}>
          {!hb ? "Agent has never checked in." : stale ? `Stale since ${when(hb.lastSeenAt)}` : `Last check ${when(hb.lastSeenAt)}`}
        </p>
      </section>

      <section>
        <h2 className="text-xs uppercase tracking-widest text-neutral-500">This week</h2>
        {week.length === 0 ? (
          <p className="mt-3 text-neutral-500">No sessions yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-800">
            {week.map(({ game, minutes }) => (
              <li key={game.id} className="flex justify-between py-2">
                <Link href={`/games/${game.id}`} className="hover:underline">{game.name}</Link>
                <span className="tabular-nums text-neutral-400">{hours(minutes)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
