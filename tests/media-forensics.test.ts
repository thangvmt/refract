import { describe, expect, it } from "vitest";
import { inspectMediaBuffer, MAX_IMAGE_BYTES } from "../src/lib/media-forensics";

function makeMinimalPng(extraChunk?: { type: string; data: string }): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  const makeChunk = (type: string, bytes: Uint8Array): number[] => {
    const len = bytes.byteLength;
    const lenBytes = [
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
    ];
    const typeBytes = Array.from(Buffer.from(type, "latin1"));
    const crcBytes = [0, 0, 0, 0];
    return [...lenBytes, ...typeBytes, ...Array.from(bytes), ...crcBytes];
  };

  const ihdr = new Uint8Array(13); // 13 zero bytes valid enough for chunk framing
  const chunks = [...makeChunk("IHDR", ihdr)];
  if (extraChunk) {
    chunks.push(...makeChunk(extraChunk.type, Buffer.from(extraChunk.data, "latin1")));
  }
  chunks.push(...makeChunk("IEND", new Uint8Array(0)));
  return new Uint8Array([...sig, ...chunks]);
}

describe("zero-dependency media forensics", () => {
  it("returns UNKNOWN (never clean) for stripped PNG without metadata", () => {
    const png = makeMinimalPng();
    const res = inspectMediaBuffer(png);
    expect(res.status).toBe("UNKNOWN");
    expect(res.format).toBe("PNG");
    expect(res.softwareTags).toEqual([]);
    expect(JSON.stringify(res).toLowerCase()).not.toContain("clean");
  });

  it("flags software markers when PNG tEXt chunk contains Photoshop", () => {
    const png = makeMinimalPng({
      type: "tEXt",
      data: "Software\0Adobe Photoshop 25.0",
    });
    const res = inspectMediaBuffer(png);
    expect(res.status).toBe("SIGNAL_DETECTED");
    expect(res.softwareTags).toContain("Adobe Photoshop");
  });

  it("rejects invalid magic bytes and oversized payloads", () => {
    expect(() => inspectMediaBuffer(new Uint8Array([1, 2, 3, 4]))).toThrow();
    const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
    oversized[0] = 0x89;
    expect(() => inspectMediaBuffer(oversized)).toThrow();
  });
});
