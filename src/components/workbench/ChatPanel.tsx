"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Bot, Eraser, Sparkles } from "lucide-react";
import type { ChatMessage } from "@/lib/types";
import { Button, cx, Spinner } from "../ui";

interface Props {
  messages: ChatMessage[];
  sending: boolean;
  enabled: boolean;
  selectedName?: string;
  onSend: (text: string) => void;
  onClear: () => void;
}

const SUGGESTIONS = [
  "What are the 3 most important issues to fix first?",
  "Fix all typography gaps",
  "Fix the colors using the design tokens",
  "Why is the layout shifted vertically?",
];

/** Very small markdown renderer: paragraphs, bullet lists, **bold**, `code`. */
function Markdown({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> :
      part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part
    );
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*[-*•]\s+(.*)/);
    if (m) list.push(m[1]);
    else {
      flush();
      if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ""))}</p>);
    }
  }
  flush();
  return <div className="prose-chat">{blocks}</div>;
}

export default function ChatPanel({ messages, sending, enabled, selectedName, onSend, onClear }: Props) {
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // Braces matter: newer Chrome returns a Promise from scrollIntoView, and an
  // effect that returns anything but a cleanup function crashes React.
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sending]);

  const send = (t: string) => {
    if (!t.trim() || sending) return;
    onSend(t.trim());
    setText("");
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-1 overflow-auto scroll-thin p-3 space-y-3">
        {messages.length === 0 && (
          <div className="pt-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <span className="size-7 rounded-lg bg-violet-500/15 grid place-items-center text-violet-300"><Sparkles className="size-4" /></span>
              Design fix agent
            </div>
            <p className="text-xs text-muted mt-2 leading-relaxed">
              Claude can inspect every gap, the live DOM and the Figma layers, then apply CSS fixes directly to the preview.
              Select an element first to talk about it.
            </p>
            <div className="mt-4 space-y-1.5">
              {SUGGESTIONS.map((s) => (
                <button key={s} disabled={!enabled} onClick={() => send(s)}
                  className="w-full text-left text-xs rounded-lg border border-line px-2.5 py-2 text-zinc-300 hover:border-violet-500/40 hover:bg-violet-500/5 disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={cx("flex gap-2", m.role === "user" && "justify-end")}>
            {m.role === "assistant" && (
              <span className="size-6 shrink-0 rounded-md bg-violet-500/15 grid place-items-center text-violet-300 mt-0.5"><Bot className="size-3.5" /></span>
            )}
            <div className={cx(
              "text-[13px] leading-relaxed rounded-xl px-3 py-2 max-w-[88%]",
              m.role === "user" ? "bg-accent-strong/90 text-white" : "bg-panel-2 border border-line text-zinc-200"
            )}>
              {m.role === "assistant" ? <Markdown text={m.content} /> : m.content}
              {!!m.changes?.length && (
                <div className="mt-2 pt-2 border-t border-white/10 space-y-0.5">
                  {m.changes.slice(0, 8).map((c) => (
                    <div key={c.id} className="font-mono text-[10.5px] text-emerald-300/90 truncate" title={c.selector}>
                      + {c.property}: {c.value}
                    </div>
                  ))}
                  {m.changes.length > 8 && <div className="text-[10.5px] text-muted">+{m.changes.length - 8} more</div>}
                </div>
              )}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex gap-2 items-center text-xs text-muted">
            <span className="size-6 rounded-md bg-violet-500/15 grid place-items-center text-violet-300"><Spinner /></span>
            Inspecting the page and the design…
          </div>
        )}
        <div ref={end} />
      </div>
      <div className="p-2.5 border-t border-line">
        {selectedName && <div className="text-[11px] text-muted mb-1.5 px-1 truncate">Context: <span className="font-mono text-violet-300">{selectedName}</span></div>}
        <div className="relative">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }}
            placeholder={enabled ? "Ask Claude to find or fix something…" : "Add ANTHROPIC_API_KEY to enable the agent"}
            disabled={!enabled}
            rows={2}
            className="w-full resize-none rounded-xl bg-bg border border-line pl-3 pr-10 py-2 text-[13px] outline-none focus:border-violet-500/60 placeholder:text-zinc-600"
          />
          <button onClick={() => send(text)} disabled={!enabled || sending || !text.trim()}
            className="absolute right-2 bottom-2.5 size-7 rounded-lg bg-accent-strong text-white grid place-items-center disabled:opacity-40">
            <ArrowUp className="size-4" />
          </button>
        </div>
        {messages.length > 0 && (
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={onClear}><Eraser className="size-3" /> Clear chat</Button>
          </div>
        )}
      </div>
    </div>
  );
}
