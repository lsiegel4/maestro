import { describe, expect, it } from "vitest";
import { imageSize, photoNote, photoSpace } from "./photos";

const url = (type: string, bytes: number[]) => `data:image/${type};base64,${btoa(String.fromCharCode(...bytes))}`;
const be = (n: number) => [n >> 8, n & 255];
/** Just enough of a JPEG: start, an APP0 and a table segment, then the frame header. */
const jpeg = (w: number, h: number) => url("jpeg", [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc0, 0, 11, 8, ...be(h), ...be(w), 1, 1, 0x11, 0]);
const png = (w: number, h: number) => url("png", [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, ...be(w), 0, 0, ...be(h)]);

describe("photos", () => {
  it("reads the size of a JPEG or PNG", () => {
    expect(imageSize(jpeg(1568, 1176))).toEqual({ w: 1568, h: 1176 });
    expect(imageSize(png(640, 480))).toEqual({ w: 640, h: 480 });
    expect(imageSize("data:image/jpeg;base64,AAAA")).toBeNull();
    expect(imageSize("not a photo")).toBeNull();
  });

  it("gives a pinned photo's board a longer side of 1000", () => {
    expect(photoSpace(jpeg(1568, 1176))).toEqual({ w: 1000, h: 750 });
    expect(photoSpace(jpeg(1176, 1568))).toEqual({ w: 750, h: 1000 });
  });

  it("numbers new photos after the chat's earlier ones", () => {
    expect(photoNote([jpeg(1568, 1176), "bad", jpeg(300, 600)], 2)).toBe(
      "[photo] This is photo 3: on a board it is 1000 wide x 750 tall.\n[photo] This is photo 5: on a board it is 500 wide x 1000 tall.",
    );
  });
});
