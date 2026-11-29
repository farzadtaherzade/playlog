export const dynamic = "force-dynamic";
import Link from "next/link";
import { library } from "@/lib/queries";
import { hours } from "@/lib/format";

export default async function Library() {
  const games = await library();
  return (
    <main className="mx-auto max-w-5xl p-6">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">Library</h1>
        <Link href="/" className="text-sm text-neutral-400">Home</Link>
      </header>
      {games.length === 0 ? (
        <p className="text-neutral-500">No games yet. Run the agent import.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {games.map((g) => (
            <li key={g.id}>
              <Link href={`/games/${g.id}`} className="block">
                {g.headerImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.headerImageUrl} alt="" className="aspect-[460/215] w-full rounded object-cover" />
                ) : (
                  <div className="aspect-[460/215] w-full rounded bg-neutral-800" />
                )}
                <p className="mt-2 truncate text-sm font-medium">{g.name}</p>
                <p className="text-lg tabular-nums">{hours(g.playedMinutes)}</p>
                {!g.isManual && g.lifetimeMinutes > 0 ? (
                  <p className="text-xs text-neutral-500">{hours(g.lifetimeMinutes)} on Steam</p>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
