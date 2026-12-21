"use client";

import { library, ThemeProvider } from "@openuidev/intelligent-ui-library";
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useRef, useState } from "react";

interface TrendResponse {
  lang: string;
  generation: "llm" | "template";
  topic: string;
  source: "monid" | "sample";
  sourceNote: string;
  monidDetail: string;
  videoCount: number;
}

const SUGGESTIONS = ["AI video tools", "AI agents", "home espresso", "indie game dev"];

export default function TrendBoard() {
  const [topic, setTopic] = useState("AI video tools");
  const [submittedTopic, setSubmittedTopic] = useState("AI video tools");
  const [sort, setSort] = useState<"views" | "recency">("views");
  const [channel, setChannel] = useState("All channels");
  const [fullLang, setFullLang] = useState<string | null>(null);
  const [visibleLang, setVisibleLang] = useState<string | null>(null);
  const [meta, setMeta] = useState<TrendResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renderErrors, setRenderErrors] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamTimer = useRef<number | null>(null);

  const load = useCallback(
    async (nextTopic: string, nextSort: "views" | "recency", nextChannel: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/trend", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic: nextTopic, sort: nextSort, channel: nextChannel }),
        });
        if (!res.ok) throw new Error(`Trend request failed (${res.status})`);
        const data = (await res.json()) as TrendResponse;
        setMeta(data);
        setFullLang(data.lang);
        // Reveal the program progressively so the screen streams in, the way
        // a model response would.
        const lines = data.lang.split("\n");
        let shown = 0;
        if (streamTimer.current) window.clearInterval(streamTimer.current);
        setVisibleLang("");
        streamTimer.current = window.setInterval(() => {
          shown = Math.min(lines.length, shown + 3);
          setVisibleLang(lines.slice(0, shown).join("\n"));
          if (shown >= lines.length && streamTimer.current) {
            window.clearInterval(streamTimer.current);
            streamTimer.current = null;
          }
        }, 60);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load("AI video tools", "views", "All channels");
    return () => {
      if (streamTimer.current) window.clearInterval(streamTimer.current);
    };
  }, [load]);

  const submit = (nextTopic: string) => {
    const clean = nextTopic.trim() || "AI video tools";
    setSubmittedTopic(clean);
    setChannel("All channels");
    void load(clean, sort, "All channels");
  };

  const handleStateUpdate = useCallback(
    (state: Record<string, unknown>) => {
      const nextSort = state["$sort"] === "recency" ? "recency" : state["$sort"] === "views" ? "views" : null;
      const nextChannel = typeof state["$channel"] === "string" ? (state["$channel"] as string) : null;
      if (nextSort && nextSort !== sort) {
        setSort(nextSort);
        void load(submittedTopic, nextSort, channel);
      } else if (nextChannel && nextChannel !== channel) {
        setChannel(nextChannel);
        void load(submittedTopic, sort, nextChannel);
      }
    },
    [channel, load, sort, submittedTopic],
  );

  const handleAction = useCallback(
    (event: { humanFriendlyMessage?: string; params?: Record<string, unknown> }) => {
      const text = `${event.humanFriendlyMessage ?? ""} ${JSON.stringify(event.params ?? {})}`;
      if (text.includes("trendboard:new-topic") || text.includes("New topic")) {
        inputRef.current?.focus();
        inputRef.current?.select();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    [],
  );

  const isStreaming = visibleLang !== null && fullLang !== null && visibleLang.length < fullLang.length;

  return (
    <ThemeProvider mode="light">
      <main className="tb-shell">
        <header className="tb-hero">
          <div className="tb-brand">
            <span className="tb-logo" aria-hidden="true">TB</span>
            <div>
              <h1>TrendBoard</h1>
              <p>Type a topic. Get a screen, not a chat reply.</p>
            </div>
          </div>
          <form
            className="tb-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit(topic);
            }}
          >
            <input
              ref={inputRef}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Try: AI video tools"
              aria-label="Topic"
            />
            <button type="submit" disabled={loading}>
              {loading ? "Building..." : "Build board"}
            </button>
          </form>
          <div className="tb-suggestions">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setTopic(s);
                  submit(s);
                }}
              >
                {s}
              </button>
            ))}
          </div>
          {meta && (
            <p className="tb-meta">
              {meta.source === "monid" ? "Live Monid data" : "Sample data fallback"} · screen
              generated via {meta.generation === "llm" ? "OpenUI Gateway model" : "deterministic OpenUI Lang template"} ·{" "}
              {meta.videoCount} videos
            </p>
          )}
        </header>

        {error && <div className="tb-error">Something went wrong: {error}</div>}
        {renderErrors.length > 0 && (
          <div className="tb-error">Render warnings: {renderErrors.slice(0, 3).join(" · ")}</div>
        )}

        <section className="tb-board" aria-live="polite">
          {visibleLang ? (
            <Renderer
              response={visibleLang}
              library={library}
              isStreaming={isStreaming}
              onStateUpdate={handleStateUpdate}
              onAction={handleAction}
              onError={(errors) =>
                setRenderErrors(errors.map((e) => e.message).filter(Boolean))
              }
            />
          ) : (
            <div className="tb-loading">Searching YouTube and building your board...</div>
          )}
        </section>

        <footer className="tb-footer">
          TrendBoard searches YouTube through Monid (discover, inspect, run on a free endpoint
          with maxCost 0), then renders the answer as an OpenUI screen. Built for Burn The Chat.
        </footer>
      </main>
      <style jsx global>{`
        .tb-shell {
          max-width: 1080px;
          margin: 0 auto;
          padding: 32px 20px 48px;
          font-family: Inter, system-ui, sans-serif;
          color: #101828;
        }
        .tb-hero {
          background: linear-gradient(135deg, #0b1b33, #123a6d);
          color: #fff;
          border-radius: 20px;
          padding: 28px;
          margin-bottom: 24px;
        }
        .tb-brand {
          display: flex;
          gap: 16px;
          align-items: center;
          margin-bottom: 20px;
        }
        .tb-logo {
          display: grid;
          place-items: center;
          width: 52px;
          height: 52px;
          border-radius: 14px;
          background: #ff4d4f;
          font-weight: 800;
          font-size: 20px;
        }
        .tb-brand h1 {
          font-size: 30px;
          line-height: 1.1;
        }
        .tb-brand p {
          opacity: 0.85;
          margin-top: 4px;
        }
        .tb-form {
          display: flex;
          gap: 10px;
        }
        .tb-form input {
          flex: 1;
          padding: 13px 16px;
          border-radius: 12px;
          border: none;
          font-size: 16px;
          color: #101828;
          background: #fff;
        }
        .tb-form button {
          padding: 13px 22px;
          border-radius: 12px;
          border: none;
          background: #ff4d4f;
          color: #fff;
          font-weight: 700;
          cursor: pointer;
        }
        .tb-form button:disabled {
          opacity: 0.6;
          cursor: wait;
        }
        .tb-suggestions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 14px;
        }
        .tb-suggestions button {
          padding: 7px 12px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.4);
          color: #fff;
          background: transparent;
          cursor: pointer;
        }
        .tb-meta {
          margin-top: 14px;
          font-size: 13px;
          opacity: 0.85;
        }
        .tb-board {
          background: #fff;
          border: 1px solid #e4e7ec;
          border-radius: 20px;
          padding: 24px;
          min-height: 420px;
        }
        .tb-loading {
          padding: 60px 0;
          text-align: center;
          color: #667085;
        }
        .tb-error {
          background: #fef3f2;
          border: 1px solid #fecdca;
          color: #b42318;
          border-radius: 12px;
          padding: 12px 16px;
          margin-bottom: 16px;
        }
        .tb-footer {
          margin-top: 20px;
          font-size: 13px;
          color: #667085;
          text-align: center;
        }
        body {
          background: #f6f8fb;
        }
      `}</style>
    </ThemeProvider>
  );
}
