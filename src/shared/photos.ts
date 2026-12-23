// Photos the student attached, numbered through a chat in the order they were sent, so the
// tutor can pin one to the board (`<board photo="2">`). The server tells the tutor each
// photo's number and size; the web app finds the same photo and uses the same size.

export interface PhotoSize {
  w: number;
  h: number;
}

/** A pinned photo's longer side, in board units (the board is 1000 wide). */
const LONG_SIDE = 1000;
/** Base64 characters to decode: a photo's size is in its first bytes. */
const HEAD_CHARS = 1 << 17;

/** Pixel size of a JPEG or PNG data URL, or null when it can't be read. */
export function imageSize(dataUrl: string): PhotoSize | null {
  const at = dataUrl.indexOf(",") + 1;
  let s: string;
  try {
    s = atob(dataUrl.slice(at, at + HEAD_CHARS));
  } catch {
    return null;
  }
  const u16 = (i: number) => (s.charCodeAt(i) << 8) | s.charCodeAt(i + 1);
  const size = (w: number, h: number) => (w > 0 && h > 0 ? { w, h } : null);
  if (s.startsWith("\x89PNG")) return size(u16(18), u16(22));
  if (!s.startsWith("\xff\xd8")) return null;
  for (let i = 2; i + 9 < s.length && s.charCodeAt(i) === 0xff; ) {
    const marker = s.charCodeAt(i + 1);
    // Start-of-frame segments hold the size; C4, C8 and CC are other tables.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(u16(i + 7), u16(i + 5));
    i += 2 + u16(i + 2);
  }
  return null;
}

/** The board's size with this photo pinned to it: the photo's shape, longer side 1000. */
export function photoSpace(dataUrl: string): PhotoSize | null {
  const px = imageSize(dataUrl);
  if (!px) return null;
  const k = LONG_SIDE / Math.max(px.w, px.h);
  return { w: Math.max(1, Math.round(px.w * k)), h: Math.max(1, Math.round(px.h * k)) };
}

/** The app's note naming photos the student just sent; `before` is how many the chat already had. */
export function photoNote(photos: readonly string[], before: number): string {
  return photos
    .flatMap((url, i) => {
      const s = photoSpace(url);
      return s ? [`[photo] This is photo ${before + i + 1}: on a board it is ${s.w} wide x ${s.h} tall.`] : [];
    })
    .join("\n");
}
