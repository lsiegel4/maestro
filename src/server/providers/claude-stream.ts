// Pure parsing of `claude -p --output-format stream-json --include-partial-messages` output
// into the few events Maestro cares about. No I/O here so it is easy to test with fixtures.

export interface TurnUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  thinkingTokens?: number;
}

export type StreamEvent =
  /** Emitted by the CLI at the start of every turn, after it accepts a user message. */
  | { kind: "init"; sessionId?: string; model?: string }
  /** Visible reply text (never thinking). */
  | { kind: "text"; text: string }
  /** The model started a (hidden) thinking block. */
  | { kind: "thinking" }
  /** The model called a tool (reading the student's files). */
  | { kind: "tool"; name: string; input: Record<string, unknown> }
  | { kind: "rate-limit"; status: string; resetsAt?: number; limitType?: string }
  /** A synthetic assistant message carrying an error (not logged in, rate limit, bad model...). */
  | { kind: "api-error"; code: string; text: string }
  | { kind: "result"; isError: boolean; subtype: string; text?: string; durationApiMs?: number; usage?: TurnUsage }
  | { kind: "control-response"; requestId: string; ok: boolean; error?: string };

type Json = Record<string, any>;

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return typeof content === "string" ? content : "";
  return content
    .filter((b: Json) => b && b.type === "text" && typeof b.text === "string")
    .map((b: Json) => b.text as string)
    .join("");
}

export class ClaudeStreamParser {
  private buf = "";
  private currentMessageId: string | undefined;
  /** API message ids whose text already arrived as deltas (so the full `assistant` copy is skipped). */
  private streamed = new Set<string>();

  /** Feed raw stdout; returns events for every complete line. */
  feed(chunk: string): StreamEvent[] {
    this.buf += chunk;
    const out: StreamEvent[] = [];
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      out.push(...this.parseLine(line));
    }
    return out;
  }

  parseLine(line: string): StreamEvent[] {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return [];
    let ev: Json;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      return [];
    }
    return this.parseEvent(ev);
  }

  parseEvent(ev: Json): StreamEvent[] {
    if (!ev || typeof ev !== "object") return [];
    // Only the main conversation; ignore anything nested under a tool call.
    if (ev.parent_tool_use_id) return [];

    switch (ev.type) {
      case "system":
        if (ev.subtype === "init") return [{ kind: "init", sessionId: ev.session_id, model: ev.model }];
        return [];

      case "stream_event": {
        const e = ev.event as Json | undefined;
        if (!e) return [];
        if (e.type === "message_start") {
          this.currentMessageId = e.message?.id ?? ev.api_message_id;
          return [];
        }
        if (e.type === "content_block_start" && e.content_block?.type === "thinking") return [{ kind: "thinking" }];
        if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && typeof e.delta.text === "string") {
          const id = ev.api_message_id ?? this.currentMessageId;
          if (id) this.streamed.add(id);
          return e.delta.text ? [{ kind: "text", text: e.delta.text }] : [];
        }
        return [];
      }

      case "assistant": {
        const msg = ev.message as Json | undefined;
        if (!msg) return [];
        const text = textOf(msg.content);
        if (ev.error || msg.model === "<synthetic>") {
          return [{ kind: "api-error", code: typeof ev.error === "string" ? ev.error : "unknown", text }];
        }
        const out: StreamEvent[] = [];
        // Fallback when the CLI did not stream this message (e.g. non-streaming retry).
        if (text && msg.id && !this.streamed.has(msg.id)) out.push({ kind: "text", text });
        if (Array.isArray(msg.content)) {
          for (const b of msg.content as Json[]) {
            if (b?.type === "tool_use" && typeof b.name === "string") out.push({ kind: "tool", name: b.name, input: b.input && typeof b.input === "object" ? b.input : {} });
          }
        }
        return out;
      }

      case "rate_limit_event": {
        const info = ev.rate_limit_info as Json | undefined;
        if (!info) return [];
        return [{ kind: "rate-limit", status: String(info.status ?? ""), resetsAt: numOrUndef(info.resetsAt), limitType: info.rateLimitType }];
      }

      case "result": {
        const u = ev.usage as Json | undefined;
        this.streamed.clear();
        this.currentMessageId = undefined;
        return [
          {
            kind: "result",
            isError: ev.is_error === true,
            subtype: String(ev.subtype ?? ""),
            text: typeof ev.result === "string" ? ev.result : undefined,
            durationApiMs: numOrUndef(ev.duration_api_ms),
            usage: u
              ? {
                  inputTokens: numOrUndef(u.input_tokens),
                  outputTokens: numOrUndef(u.output_tokens),
                  cacheReadTokens: numOrUndef(u.cache_read_input_tokens),
                  cacheCreationTokens: numOrUndef(u.cache_creation_input_tokens),
                  thinkingTokens: numOrUndef(u.output_tokens_details?.thinking_tokens),
                }
              : undefined,
          },
        ];
      }

      case "control_response": {
        const r = ev.response as Json | undefined;
        if (!r) return [];
        return [{ kind: "control-response", requestId: String(r.request_id ?? ""), ok: r.subtype === "success", error: r.error }];
      }

      default:
        return [];
    }
  }
}

function numOrUndef(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

// ---- failures -> short human messages ----

export interface FailureInfo {
  /** `error` field of the CLI's synthetic assistant message, e.g. "rate_limit". */
  code?: string;
  /** Text of the synthetic message / result, or the process's stderr. */
  text?: string;
  /** Unix seconds from the latest rate_limit_event. */
  resetsAt?: number;
}

export const CRASH_MESSAGE = "The tutor stopped unexpectedly. Send your message again to continue.";
export const NOT_LOGGED_IN_MESSAGE = "Claude Code isn't signed in. Sign in with Claude, then try again.";

export function formatReset(resetsAtSec: number, now = new Date()): string {
  const d = new Date(resetsAtSec * 1000);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? `at ${time}` : `${d.toLocaleDateString([], { weekday: "short" })} at ${time}`;
}

export function describeFailure(f: FailureInfo, now = new Date()): string {
  const code = f.code ?? "";
  const text = (f.text ?? "").trim();

  if (code === "authentication_failed" || code === "oauth_org_not_allowed" || /not logged in|please run \/login|invalid api key|oauth token (has )?expired/i.test(text)) {
    return NOT_LOGGED_IN_MESSAGE;
  }
  if (code === "rate_limit" || /usage limit|rate limit|hit your( \w+)? limit/i.test(text)) {
    if (f.resetsAt) return `You've reached your Claude usage limit. It resets ${formatReset(f.resetsAt, now)}.`;
    const m = /resets? ([^.·\n]{2,40})/i.exec(text);
    return m ? `You've reached your Claude usage limit. It resets ${m[1]!.trim()}.` : "You've reached your Claude usage limit. Try again later.";
  }
  if (code === "billing_error") return "Claude reported a billing problem with your account. Check your plan at claude.ai.";
  if (code === "account_on_hold") return "Your Claude account is on hold. Check claude.ai for details.";
  if (code === "model_not_found") return "This model isn't available on your Claude plan. Pick another model.";
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|connection error|unable to connect|fetch failed|network/i.test(text)) {
    return "Can't reach Claude. Check your internet connection and try again.";
  }
  if (code === "server_error" || /overloaded|\b(500|502|503|529)\b/i.test(text)) {
    return "Claude is temporarily unavailable. Try again in a moment.";
  }
  if (text) {
    const first = text.split("\n")[0]!.trim();
    return first.length > 200 ? first.slice(0, 197) + "..." : first;
  }
  return "Something went wrong talking to Claude. Try again.";
}
