// Short relative times for the chats rail: "Just now", "5 min ago", "Yesterday", "Mar 3".

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function relativeTime(ts: number, now: number = Date.now()): string {
  const diff = now - ts;
  if (diff < MIN) return "Just now";
  if (diff < HOUR) return `${Math.floor(diff / MIN)} min ago`;
  const then = new Date(ts);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (ts >= startOfToday) {
    const h = Math.floor(diff / HOUR);
    return h === 1 ? "1 hour ago" : `${h} hours ago`;
  }
  if (ts >= startOfToday - DAY) return "Yesterday";
  if (ts >= startOfToday - 6 * DAY) return then.toLocaleDateString("en-US", { weekday: "long" });
  return shortDate(ts, now);
}

/** "Mar 3", with the year when it isn't this one. */
export function shortDate(ts: number, now: number = Date.now()): string {
  const then = new Date(ts);
  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return then.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** How long ago, in words that fit "You, …": "3 days ago", "a week ago", "2 months ago". */
export function agoTime(ts: number, now: number = Date.now()): string {
  const days = Math.max(1, Math.round((now - ts) / DAY));
  if (days < 7) return days === 1 ? "a day ago" : `${days} days ago`;
  if (days < 11) return "a week ago";
  if (days < 28) return `${Math.round(days / 7)} weeks ago`;
  if (days < 46) return "a month ago";
  return `${Math.round(days / 30)} months ago`;
}

/** Short future times for the review queue: "later today", "tomorrow", "in 3 days". */
export function untilTime(ts: number, now: number = Date.now()): string {
  const startOf = (t: number) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((startOf(ts) - startOf(now)) / DAY);
  if (days <= 0) return "later today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}
