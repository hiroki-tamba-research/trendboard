import { computeStats, generateTrendLang, getTrendData } from "@/lib/trendboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    topic?: unknown;
    sort?: unknown;
    channel?: unknown;
  };
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  const sort = body.sort === "recency" ? "recency" : "views";
  const channel = typeof body.channel === "string" ? body.channel : "All channels";

  const data = await getTrendData(topic || "AI video tools");
  const { lang, generation } = await generateTrendLang(data, { sort, channel });
  const stats = computeStats(data.videos);

  return Response.json({
    lang,
    generation,
    topic: data.topic,
    source: data.source,
    sourceNote: data.sourceNote,
    monidDetail: data.monidDetail,
    stats,
    videoCount: data.videos.length,
  });
}
