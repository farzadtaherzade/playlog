import { NextResponse } from "next/server";
import { db } from "@/lib/db";

type ImportedGame = {
  appId: number;
  name: string;
  playtimeMinutes: number;
  headerImageUrl: string | null;
};

export async function POST(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.AGENT_TOKEN}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = (await req.json()) as { games?: ImportedGame[] };
  const games = Array.isArray(body.games) ? body.games : [];

  let imported = 0;
  let skipped = 0;

  for (const g of games) {
    if (!g || typeof g.appId !== "number" || !(g.playtimeMinutes > 0)) {
      skipped++;
      continue;
    }
    // baselineMinutes is written only on create: a game bought after setup must
    // start at 0 played-since rather than inherit its whole lifetime.
    await db.game.upsert({
      where: { steamAppId: g.appId },
      create: {
        steamAppId: g.appId,
        name: g.name,
        headerImageUrl: g.headerImageUrl,
        baselineMinutes: g.playtimeMinutes,
      },
      update: { name: g.name, headerImageUrl: g.headerImageUrl },
    });
    imported++;
  }

  return NextResponse.json({ imported, skipped });
}
