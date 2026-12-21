import { generateSystemPrompt } from "@openuidev/lang-core";
import librarySpec from "@/generated/spec.json";

export interface VideoItem {
  title: string;
  channel: string;
  views: number;
  url: string;
  publishedAt: string | null;
  duration: string | null;
}

export interface TrendData {
  topic: string;
  videos: VideoItem[];
  source: "monid" | "sample";
  sourceNote: string;
  monidDetail: string;
}

export interface TrendStats {
  count: number;
  totalViews: number;
  medianViews: number;
  topChannel: string;
  outliers: Array<VideoItem & { multiple: number }>;
}

const MONID_BASE = "https://api.monid.ai";

function parseViews(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value !== "string") return 0;
  const cleaned = value.replace(/,/g, "").trim().toLowerCase();
  const match = cleaned.match(/([\d.]+)\s*([kmb])?/);
  if (!match) return 0;
  const base = parseFloat(match[1]);
  const mult = match[2] === "k" ? 1e3 : match[2] === "m" ? 1e6 : match[2] === "b" ? 1e9 : 1;
  return Math.round(base * mult);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return null;
}

function normalizeVideo(raw: unknown): VideoItem | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const snippet = asRecord(obj.snippet) ?? {};
  const stats = asRecord(obj.statistics) ?? {};
  const title = pickString(obj, ["title", "name", "videoTitle"]) ?? pickString(snippet, ["title"]);
  if (!title) return null;
  const channel =
    pickString(obj, ["channel", "channelTitle", "author", "channelName", "uploader"]) ??
    pickString(asRecord(obj.channel) ?? {}, ["name", "title", "handle"]) ??
    pickString(snippet, ["channelTitle"]) ??
    "Unknown channel";
  const views = parseViews(
    obj.views ?? obj.viewCount ?? obj.view_count ?? obj.viewsText ?? stats.viewCount,
  );
  const id =
    pickString(obj, ["videoId", "id", "video_id"]) ??
    pickString(asRecord(obj.id) ?? {}, ["videoId"]);
  const url =
    pickString(obj, ["url", "link", "videoUrl", "watchUrl"]) ??
    (id ? `https://www.youtube.com/watch?v=${id}` : "https://www.youtube.com");
  const publishedAt =
    pickString(obj, ["publishedAt", "published_at", "published", "date", "uploadDate", "postedAt"]) ??
    pickString(snippet, ["publishedAt"]);
  const durationSeconds =
    typeof obj.durationSeconds === "number" ? obj.durationSeconds : undefined;
  const duration =
    pickString(obj, ["duration", "length", "durationText"]) ??
    (durationSeconds !== undefined
      ? `${Math.floor(durationSeconds / 60)}:${String(Math.floor(durationSeconds % 60)).padStart(2, "0")}`
      : undefined);
  return { title, channel, views, url, publishedAt: publishedAt ?? null, duration: duration ?? null };
}

function extractVideos(payload: unknown, depth = 0): VideoItem[] {
  if (depth > 6 || payload == null) return [];
  if (Array.isArray(payload)) {
    const direct = payload.map(normalizeVideo).filter((v): v is VideoItem => v !== null);
    if (direct.length > 0) return direct;
    for (const item of payload) {
      const found = extractVideos(item, depth + 1);
      if (found.length > 0) return found;
    }
    return [];
  }
  const obj = asRecord(payload);
  if (!obj) return [];
  for (const key of ["results", "videos", "items", "data", "output", "result", "entries"]) {
    if (key in obj) {
      const found = extractVideos(obj[key], depth + 1);
      if (found.length > 0) return found;
    }
  }
  for (const value of Object.values(obj)) {
    const found = extractVideos(value, depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

async function monidPost(path: string, body: unknown, apiKey: string): Promise<unknown> {
  const res = await fetch(`${MONID_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  if (!res.ok) {
    throw new Error(`Monid ${path} failed (${res.status}): ${text.slice(0, 240)}`);
  }
  return json;
}

function findFreeYouTubeEndpoint(discoverPayload: unknown): { provider: string; endpoint: string } {
  const fallback = { provider: "sft", endpoint: "/free/youtube/search" };
  const text = JSON.stringify(discoverPayload ?? "");
  if (text.includes("/free/youtube/search")) {
    return { provider: text.includes('"sft"') ? "sft" : fallback.provider, endpoint: "/free/youtube/search" };
  }
  return fallback;
}

async function fetchFromMonid(topic: string, apiKey: string): Promise<TrendData> {
  const discovered = await monidPost(
    "/v1/discover",
    { query: "youtube search videos", limit: 10 },
    apiKey,
  );
  const { provider, endpoint } = findFreeYouTubeEndpoint(discovered);
  let inspectNote = "inspect skipped";
  try {
    const inspected = await monidPost("/v1/inspect", { provider, endpoint }, apiKey);
    inspectNote = `inspect ok (${JSON.stringify(inspected).slice(0, 120)})`;
  } catch (error) {
    inspectNote = `inspect failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  const runPayload = await monidPost(
    "/v1/run",
    {
      provider,
      endpoint,
      input: { query: topic, limit: 10 },
      maxCost: 0,
    },
    apiKey,
  );
  const videos = extractVideos(runPayload).slice(0, 12);
  if (videos.length === 0) {
    throw new Error("Monid run returned no recognizable video results");
  }
  return {
    topic,
    videos,
    source: "monid",
    sourceNote: "Live data via Monid (free endpoint, maxCost 0)",
    monidDetail: `discover -> ${provider} ${endpoint}; ${inspectNote}; run ok`,
  };
}

const SAMPLE_VIDEOS: VideoItem[] = [
  { title: "I Tested Every AI Video Tool So You Don't Have To", channel: "Creator Lab", views: 1840000, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", publishedAt: "2026-11-18", duration: "14:22" },
  { title: "AI Video Tools in 2026: The Honest Tier List", channel: "Pixel Foundry", views: 962000, url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", publishedAt: "2026-12-02", duration: "11:05" },
  { title: "Make a Product Ad With AI in 10 Minutes", channel: "Creator Lab", views: 745000, url: "https://www.youtube.com/watch?v=YE7VzlLtp-4", publishedAt: "2026-11-27", duration: "10:41" },
  { title: "Text to Video: 5 Workflows That Actually Ship", channel: "Frame Theory", views: 388000, url: "https://www.youtube.com/watch?v=eRsGy_F2vJw", publishedAt: "2026-12-08", duration: "16:30" },
  { title: "AI B-Roll for Faceless Channels, Full Guide", channel: "Quiet Uploads", views: 251000, url: "https://www.youtube.com/watch?v=WhWc3b3KhnY", publishedAt: "2026-10-30", duration: "12:18" },
  { title: "I Replaced My Editor With AI Video Tools", channel: "Pixel Foundry", views: 198000, url: "https://www.youtube.com/watch?v=LXb3EKWsInQ", publishedAt: "2026-12-11", duration: "9:57" },
  { title: "Avatar Videos That Don't Look Fake", channel: "Frame Theory", views: 121000, url: "https://www.youtube.com/watch?v=1La4QzGeaaQ", publishedAt: "2026-11-09", duration: "8:44" },
  { title: "AI Captions and Hooks: Retention Breakdown", channel: "Quiet Uploads", views: 64000, url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", publishedAt: "2026-12-15", duration: "7:26" },
  { title: "Shorts With AI: 30 Days of Posting Results", channel: "Shortform Studio", views: 47000, url: "https://www.youtube.com/watch?v=eRsGy_F2vJw", publishedAt: "2026-12-17", duration: "6:12" },
  { title: "The AI Video Stack I Use Every Week", channel: "Creator Lab", views: 33000, url: "https://www.youtube.com/watch?v=YE7VzlLtp-4", publishedAt: "2026-12-19", duration: "13:03" },
];

export async function getTrendData(topic: string): Promise<TrendData> {
  const cleanTopic = topic.trim() || "AI video tools";
  const apiKey = process.env.MONID_API_KEY?.trim();
  if (apiKey) {
    try {
      return await fetchFromMonid(cleanTopic, apiKey);
    } catch (error) {
      return {
        topic: cleanTopic,
        videos: SAMPLE_VIDEOS,
        source: "sample",
        sourceNote: "Sample data (Monid request failed, demo fallback active)",
        monidDetail: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return {
    topic: cleanTopic,
    videos: SAMPLE_VIDEOS,
    source: "sample",
    sourceNote: "Sample data (MONID_API_KEY not set)",
    monidDetail: "MONID_API_KEY missing; bundled sample data used",
  };
}

export function computeStats(videos: VideoItem[]): TrendStats {
  const sortedViews = [...videos.map((v) => v.views)].sort((a, b) => a - b);
  const mid = Math.floor(sortedViews.length / 2);
  const medianViews =
    sortedViews.length === 0
      ? 0
      : sortedViews.length % 2 === 1
        ? sortedViews[mid]
        : Math.round((sortedViews[mid - 1] + sortedViews[mid]) / 2);
  const totalViews = videos.reduce((sum, v) => sum + v.views, 0);
  const byChannel = new Map<string, number>();
  for (const v of videos) byChannel.set(v.channel, (byChannel.get(v.channel) ?? 0) + v.views);
  const topChannel = [...byChannel.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "None";
  const outliers = videos
    .filter((v) => medianViews > 0 && v.views >= medianViews * 3)
    .map((v) => ({ ...v, multiple: Math.round((v.views / medianViews) * 10) / 10 }))
    .sort((a, b) => b.views - a.views);
  return { count: videos.length, totalViews, medianViews, topChannel, outliers };
}

export function formatViews(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function q(value: string): string {
  return JSON.stringify(value);
}

function shortLabel(title: string, index: number): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean.length > 26 ? `V${index + 1} ${clean.slice(0, 22)}...` : `V${index + 1} ${clean}`;
}

export interface LangOptions {
  sort: "views" | "recency";
  channel: string;
}

export function buildTrendLang(data: TrendData, options: LangOptions): string {
  const stats = computeStats(data.videos);
  const channels = [...new Set(data.videos.map((v) => v.channel))];
  const filtered =
    options.channel && options.channel !== "All channels"
      ? data.videos.filter((v) => v.channel === options.channel)
      : data.videos;
  const display = [...filtered].sort((a, b) =>
    options.sort === "recency"
      ? String(b.publishedAt ?? "").localeCompare(String(a.publishedAt ?? ""))
      : b.views - a.views,
  );
  const chartData = display
    .slice(0, 10)
    .map((v, i) => `{label: ${q(shortLabel(v.title, i))}, views: ${v.views}}`)
    .join(", ");
  const channelOptions = ["All channels", ...channels].map(q).join(", ");

  const lines: string[] = [];
  lines.push(`$sort = ${q(options.sort)}`);
  lines.push(`$channel = ${q(options.channel || "All channels")}`);
  lines.push(
    `header = Col([Title(${q(`TrendBoard: ${data.topic}`)}, "2xl"), Row([Badge("YouTube search via Monid", "info", "youtube"), Badge(${q(data.sourceNote)}, ${data.source === "monid" ? q("success") : q("warning")})], 1, null, null, true), Text("A live screen built from search results: what is getting watched, which channels lead, and which videos break away from the pack.", "sm")], 2)`,
  );
  lines.push(
    `statVideos = Card([Caption("Videos found"), Title(${q(String(stats.count))}, "2xl"), Text("in this result set", "xs")])`,
  );
  lines.push(
    `statTotal = Card([Caption("Total views"), Title(${q(formatViews(stats.totalViews))}, "2xl"), Text("across all results", "xs")])`,
  );
  lines.push(
    `statMedian = Card([Caption("Median views"), Title(${q(formatViews(stats.medianViews))}, "2xl"), Text("the typical video", "xs")])`,
  );
  lines.push(
    `statChannel = Card([Caption("Top channel"), Title(${q(stats.topChannel)}, "lg"), Text("by total views", "xs")])`,
  );
  lines.push(`stats = Grid([statVideos, statTotal, statMedian, statChannel], 4, 170, 3)`);
  lines.push(
    `controls = Card([Row([Col([Label("Sort videos"), SegmentedControl($sort, ["views", "recency"])], 2), Col([Label("Filter by channel"), Select($channel, [${channelOptions}], "Channel", "All channels")], 2), Button("New topic", @ToAssistant("trendboard:new-topic"), "solid", "primary", "md", "refresh-cw")], 4, "end", "between", true)])`,
  );
  lines.push(
    `chartCard = Card([Title("Views per video", "md"), Text("Sorted by ${options.sort === "recency" ? "recency" : "views"}${options.channel !== "All channels" ? `, channel: ${options.channel}` : ""}.", "sm"), Chart("bar", [${chartData}], "label", ["views"], null, null, 280)])`,
  );

  display.slice(0, 8).forEach((v, i) => {
    const badges = [
      `Badge(${q(`${formatViews(v.views)} views`)}, "info", "eye")`,
      v.publishedAt ? `Badge(${q(v.publishedAt)}, "neutral", "calendar")` : null,
      v.duration ? `Badge(${q(v.duration)}, "neutral", "clock")` : null,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      `v${i} = Card([Col([Title(${q(v.title)}, "md"), Caption(${q(v.channel)}), Row([${badges}], 1, null, null, true), Link("Watch on YouTube", ${q(v.url)})], 2)])`,
    );
  });
  const cardRefs = display.slice(0, 8).map((_, i) => `v${i}`).join(", ");
  lines.push(`videosTitle = Title("Videos", "lg")`);
  lines.push(`videoGrid = Grid([${cardRefs}], 2, 320, 3)`);

  if (stats.outliers.length > 0) {
    const rows = stats.outliers
      .map(
        (v) =>
          `[${q(v.title)}, ${q(v.channel)}, ${q(formatViews(v.views))}, ${q(`${v.multiple}x`)}]`,
      )
      .join(", ");
    lines.push(
      `outliers = Card([Title("Outliers", "md"), Text("Videos at least 3x the median of ${formatViews(stats.medianViews)} views. These are the uploads breaking away from the pack.", "sm"), Table(["Video", "Channel", "Views", "x median"], [${rows}])])`,
    );
  } else {
    lines.push(
      `outliers = Card([Title("Outliers", "md"), Text("No video reaches 3x the median of ${formatViews(stats.medianViews)} views in this set. Attention is spread evenly.", "sm")])`,
    );
  }
  lines.push(
    `footer = Text("Data path: Monid discover, inspect, then run on a free YouTube search endpoint with maxCost 0. Screen generated as OpenUI Lang and rendered live.", "xs")`,
  );
  lines.push(`root = Col([header, stats, controls, chartCard, videosTitle, videoGrid, outliers, footer])`);
  return lines.join("\n");
}

async function generateWithLlm(data: TrendData, options: LangOptions): Promise<string | null> {
  const apiKey = process.env.THESYS_API_KEY?.trim();
  if (!apiKey) return null;
  const { promptOptions, ...library } = librarySpec as unknown as {
    promptOptions?: unknown;
    [key: string]: unknown;
  };
  const system = generateSystemPrompt({
    library: library as never,
    promptOptions: promptOptions as never,
  });
  const stats = computeStats(data.videos);
  const userPrompt = [
    "Build a TrendBoard screen from this YouTube search data. The screen must include:",
    "- A header Title with the topic and badges for the data source.",
    "- Stat tiles: videos found, total views, median views, top channel.",
    "- Controls: SegmentedControl bound to $sort with options views/recency, a Select bound to $channel listing All channels plus every channel, and a Button labeled New topic with action @ToAssistant(\"trendboard:new-topic\"). Declare $sort and $channel with the current values.",
    "- A bar Chart of views per video.",
    "- Video cards with title, channel, view count, and a Watch on YouTube Link.",
    "- An outliers Table for videos at least 3x the median.",
    `Current sort: ${options.sort}. Current channel filter: ${options.channel}. Apply them to ordering and filtering.`,
    `Data: ${JSON.stringify({ topic: data.topic, sourceNote: data.sourceNote, stats, videos: data.videos })}`,
  ].join("\n");
  const res = await fetch("https://api.thesys.dev/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "google/gemini-4-hydrogen-free",
      messages: [
        { role: "system", content: system },
        { role: "user", content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content?.trim() ?? "";
  const cleaned = content.replace(/^```(?:openui-lang|openui)?\s*/i, "").replace(/```\s*$/, "").trim();
  if (cleaned.includes("root =") && cleaned.includes("Chart(")) return cleaned;
  return null;
}

export async function generateTrendLang(
  data: TrendData,
  options: LangOptions,
): Promise<{ lang: string; generation: "llm" | "template" }> {
  try {
    const llmLang = await generateWithLlm(data, options);
    if (llmLang) return { lang: llmLang, generation: "llm" };
  } catch {
    // Fall through to the deterministic template.
  }
  return { lang: buildTrendLang(data, options), generation: "template" };
}
