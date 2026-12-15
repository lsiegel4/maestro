import { describe, expect, it } from "vitest";
import { ClaudeStreamParser, describeFailure, NOT_LOGGED_IN_MESSAGE, type StreamEvent } from "./claude-stream.js";

// Trimmed lines captured from `claude -p --output-format stream-json --include-partial-messages --verbose` (2.1.335).
const SID = "60859fdd-ee4a-47be-abb1-1a74a9af83ea";
const L = {
  init: JSON.stringify({ type: "system", subtype: "init", session_id: SID, model: "claude-haiku-5-5", tools: [] }),
  status: JSON.stringify({ type: "system", subtype: "status", status: "requesting", session_id: SID }),
  msgStart: JSON.stringify({ type: "stream_event", event: { type: "message_start", message: { id: "msg_1", role: "assistant", content: [] } }, session_id: SID, parent_tool_use_id: null }),
  thinkStart: JSON.stringify({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }, parent_tool_use_id: null, api_message_id: "msg_1" }),
  thinkTokens: JSON.stringify({ type: "system", subtype: "thinking_tokens", estimated_tokens: 50 }),
  sigDelta: JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "abc" } }, parent_tool_use_id: null, api_message_id: "msg_1" }),
  thinkDelta: JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "secret reasoning" } }, parent_tool_use_id: null, api_message_id: "msg_1" }),
  assistantThinking: JSON.stringify({ type: "assistant", message: { model: "claude-haiku-5-5", id: "msg_1", role: "assistant", content: [{ type: "thinking", thinking: "", signature: "x" }] }, parent_tool_use_id: null }),
  textStart: JSON.stringify({ type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }, parent_tool_use_id: null, api_message_id: "msg_1" }),
  delta: (t: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: t } }, parent_tool_use_id: null, api_message_id: "msg_1" }),
  assistantText: JSON.stringify({ type: "assistant", message: { model: "claude-haiku-5-5", id: "msg_1", role: "assistant", content: [{ type: "text", text: "Hello there." }] }, parent_tool_use_id: null }),
  rateAllowed: JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: 1797150600, rateLimitType: "five_hour" } }),
  result: JSON.stringify({
    type: "result", subtype: "success", is_error: false, duration_api_ms: 542, result: "Hello there.", session_id: SID,
    usage: { input_tokens: 2, cache_creation_input_tokens: 651, cache_read_input_tokens: 10, output_tokens: 6, output_tokens_details: { thinking_tokens: 3 } },
  }),
  interruptAck: JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "int-0", response: { still_queued: [] } } }),
  interruptResult: JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, duration_api_ms: 0, session_id: SID, usage: { output_tokens: 0 } }),
  notLoggedIn: JSON.stringify({
    type: "assistant", error: "authentication_failed", is_api_error_message: true,
    message: { id: "b0be", model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "Not logged in · Please run /login" }] }, parent_tool_use_id: null,
  }),
  notLoggedInResult: JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", terminal_reason: "api_error" }),
  rateLimited: JSON.stringify({
    type: "assistant", error: "rate_limit",
    message: { id: "s2", model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "You've hit your limit · resets 3pm" }] }, parent_tool_use_id: null,
  }),
  nested: JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "subagent" } }, parent_tool_use_id: "toolu_1" }),
};

function feedAll(lines: string[]): StreamEvent[] {
  const p = new ClaudeStreamParser();
  return p.feed(lines.join("\n") + "\n");
}

describe("ClaudeStreamParser", () => {
  it("turns a normal turn into init, text deltas and a result; thinking text never leaks", () => {
    const evs = feedAll([L.init, L.status, L.msgStart, L.thinkStart, L.thinkTokens, L.thinkDelta, L.sigDelta, L.assistantThinking, L.textStart, L.delta("Hello"), L.delta(" there."), L.assistantText, L.rateAllowed, L.result]);
    expect(evs.map((e) => e.kind)).toEqual(["init", "thinking", "text", "text", "rate-limit", "result"]);
    expect(evs.filter((e) => e.kind === "text").map((e) => (e as { text: string }).text).join("")).toBe("Hello there.");
    expect(JSON.stringify(evs)).not.toContain("secret reasoning");
    const result = evs.at(-1);
    expect(result).toMatchObject({ kind: "result", isError: false, subtype: "success", durationApiMs: 542, usage: { inputTokens: 2, outputTokens: 6, cacheReadTokens: 10, cacheCreationTokens: 651, thinkingTokens: 3 } });
    expect(evs[0]).toEqual({ kind: "init", sessionId: SID, model: "claude-haiku-5-5" });
  });

  it("handles lines split across chunks", () => {
    const p = new ClaudeStreamParser();
    const all = [L.msgStart, L.delta("ab"), L.delta("cd")].join("\n") + "\n";
    const out: StreamEvent[] = [];
    for (let i = 0; i < all.length; i += 7) out.push(...p.feed(all.slice(i, i + 7)));
    expect(out).toEqual([{ kind: "text", text: "ab" }, { kind: "text", text: "cd" }]);
  });

  it("falls back to the full assistant message when nothing was streamed", () => {
    const evs = feedAll([L.msgStart, L.assistantText, L.result]);
    expect(evs[0]).toEqual({ kind: "text", text: "Hello there." });
  });

  it("reports tool calls from the full assistant message", () => {
    const toolMsg = JSON.stringify({
      type: "assistant",
      message: { model: "claude-sonnet-5-5", id: "msg_2", role: "assistant", content: [{ type: "tool_use", id: "toolu_9", name: "Read", input: { file_path: "/m/s1/notes/page-04.txt" } }] },
      parent_tool_use_id: null,
    });
    expect(feedAll([toolMsg])).toEqual([{ kind: "tool", name: "Read", input: { file_path: "/m/s1/notes/page-04.txt" } }]);
  });

  it("ignores garbage, non-JSON and nested tool events", () => {
    expect(feedAll(["not json", "{broken", "", L.nested, L.thinkTokens])).toEqual([]);
  });

  it("reports interrupts as a control response followed by an error result", () => {
    const evs = feedAll([L.interruptAck, L.interruptResult]);
    expect(evs[0]).toEqual({ kind: "control-response", requestId: "int-0", ok: true, error: undefined });
    expect(evs[1]).toMatchObject({ kind: "result", isError: true, subtype: "error_during_execution" });
  });

  it("surfaces synthetic error messages as api-error, not tutor text", () => {
    const evs = feedAll([L.init, L.notLoggedIn, L.notLoggedInResult]);
    expect(evs.map((e) => e.kind)).toEqual(["init", "api-error", "result"]);
    expect(evs[1]).toEqual({ kind: "api-error", code: "authentication_failed", text: "Not logged in · Please run /login" });
    expect(evs[2]).toMatchObject({ isError: true, text: "Not logged in · Please run /login" });
  });
});

describe("describeFailure", () => {
  const now = new Date(1797140000 * 1000);
  it("maps auth errors to a login hint", () => {
    expect(describeFailure({ code: "authentication_failed", text: "Not logged in · Please run /login" })).toBe(NOT_LOGGED_IN_MESSAGE);
    expect(describeFailure({ text: "Invalid API key · Please run /login" })).toBe(NOT_LOGGED_IN_MESSAGE);
  });
  it("includes the reset time for usage limits", () => {
    expect(describeFailure({ code: "rate_limit", text: "You've hit your limit", resetsAt: 1797150600 }, now)).toMatch(/^You've reached your Claude usage limit\. It resets .*\d.*\.$/);
    expect(describeFailure({ code: "rate_limit", text: "You've hit your limit · resets 3pm" }, now)).toBe("You've reached your Claude usage limit. It resets 3pm.");
    expect(describeFailure({ code: "rate_limit" }, now)).toBe("You've reached your Claude usage limit. Try again later.");
  });
  it("maps network, server, model and unknown errors", () => {
    expect(describeFailure({ text: "API Error: Connection error. (ECONNREFUSED)" })).toMatch(/internet connection/);
    expect(describeFailure({ code: "server_error", text: "API Error: 529 overloaded" })).toMatch(/temporarily unavailable/);
    expect(describeFailure({ code: "model_not_found", text: "There's an issue with the selected model" })).toMatch(/Pick another model/);
    expect(describeFailure({ text: "Weird thing\nstack..." })).toBe("Weird thing");
    expect(describeFailure({})).toMatch(/Something went wrong/);
  });
});
