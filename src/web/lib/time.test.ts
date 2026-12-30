import { describe, expect, it } from "vitest";
import { agoTime, relativeTime, untilTime } from "./time";

describe("relativeTime", () => {
  const now = new Date(2026, 11, 12, 15, 0).getTime();

  it("formats recent times", () => {
    expect(relativeTime(now - 10_000, now)).toBe("Just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(relativeTime(now - 60 * 60_000, now)).toBe("1 hour ago");
    expect(relativeTime(now - 3 * 60 * 60_000, now)).toBe("3 hours ago");
  });

  it("formats older days", () => {
    expect(relativeTime(new Date(2026, 11, 11, 20, 0).getTime(), now)).toBe("Yesterday");
    expect(relativeTime(new Date(2026, 11, 8, 9, 0).getTime(), now)).toBe("Tuesday");
    expect(relativeTime(new Date(2026, 2, 3, 9, 0).getTime(), now)).toBe("Mar 3");
    expect(relativeTime(new Date(2025, 2, 3, 9, 0).getTime(), now)).toBe("Mar 3, 2025");
  });
});

describe("untilTime", () => {
  const now = new Date(2026, 11, 12, 15, 0).getTime();
  it("counts calendar days ahead", () => {
    expect(untilTime(new Date(2026, 11, 12, 22, 0).getTime(), now)).toBe("later today");
    expect(untilTime(new Date(2026, 11, 13, 1, 0).getTime(), now)).toBe("tomorrow");
    expect(untilTime(new Date(2026, 11, 16, 9, 0).getTime(), now)).toBe("in 4 days");
  });
});

describe("agoTime", () => {
  it("rounds to the words people use", () => {
    const ago = (days: number) => agoTime(1e12 - days * 86_400_000, 1e12);
    expect([0, 1, 3, 7, 10, 14, 24, 30, 45, 62, 90].map(ago)).toEqual(["a day ago", "a day ago", "3 days ago", "a week ago", "a week ago", "2 weeks ago", "3 weeks ago", "a month ago", "a month ago", "2 months ago", "3 months ago"]);
  });
});
