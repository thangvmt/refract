import type { MediaSignals } from "./schemas";

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const KNOWN_SOFTWARE_MARKERS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /adobe\s*photoshop/i, label: "Adobe Photoshop" },
  { pattern: /adobe\s*illustrator/i, label: "Adobe Illustrator" },
  { pattern: /adobe\s*lightroom/i, label: "Adobe Lightroom" },
  { pattern: /\bgimp\b/i, label: "GIMP" },
  { pattern: /\bcanva\b/i, label: "Canva" },
  { pattern: /\bfigma\b/i, label: "Figma" },
  { pattern: /\bphotopea\b/i, label: "Photopea" },
  { pattern: /\bcomfyui\b/i, label: "ComfyUI" },
  { pattern: /\bmidjourney\b/i, label: "Midjourney" },
  { pattern: /dall[\s-]*e/i, label: "DALL-E" },
  { pattern: /stable\s*diffusion/i, label: "Stable Diffusion" },
  { pattern: /\baffinity\b/i, label: "Affinity" },
];

function detectImageFormat(buf: Uint8Array): "PNG" | "JPEG" | "WEBP" | "UNKNOWN" {
  if (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "PNG";
  }

  if (buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "JPEG";
  }

  if (
    buf.byteLength >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "WEBP";
  }

  return "UNKNOWN";
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function extractSoftwareMatches(text: string): string[] {
  const found = new Set<string>();
  for (const marker of KNOWN_SOFTWARE_MARKERS) {
    if (marker.pattern.test(text)) {
      found.add(marker.label);
    }
  }
  return Array.from(found);
}

function scanPngMetadata(buf: Uint8Array): {
  softwareTags: string[];
  hasExif: boolean;
  hasC2pa: boolean;
} {
  const decoder = new TextDecoder("latin1");
  const tags = new Set<string>();
  let hasExif = false;
  let hasC2pa = false;

  let offset = 8;
  while (offset + 12 <= buf.byteLength) {
    const length = readUint32BE(buf, offset);
    const type = decoder.decode(buf.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.byteLength) break;

    if (type === "tEXt" || type === "iTXt" || type === "zTXt") {
      const text = decoder.decode(buf.subarray(dataStart, dataEnd));
      for (const m of extractSoftwareMatches(text)) {
        tags.add(m);
      }
      if (/c2pa|jumbf|adobe:xmp|photoshop/i.test(text)) {
        if (/c2pa|jumbf/i.test(text)) hasC2pa = true;
      }
    } else if (type === "eXIf") {
      hasExif = true;
      const text = decoder.decode(buf.subarray(dataStart, dataEnd));
      for (const m of extractSoftwareMatches(text)) {
        tags.add(m);
      }
    } else if (type === "caBX" || type === "c2pa") {
      hasC2pa = true;
    }

    if (type === "IEND") break;
    offset = dataEnd + 4;
  }

  return { softwareTags: Array.from(tags), hasExif, hasC2pa };
}

function scanJpegMetadata(buf: Uint8Array): {
  softwareTags: string[];
  hasExif: boolean;
  hasC2pa: boolean;
} {
  const decoder = new TextDecoder("latin1");
  const tags = new Set<string>();
  let hasExif = false;
  let hasC2pa = false;

  let offset = 2;
  while (offset + 4 <= buf.byteLength) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }

    const segLen = (buf[offset + 2] << 8) | buf[offset + 3];
    const segEnd = offset + 2 + segLen;
    if (segLen < 2 || segEnd > buf.byteLength) break;

    if (
      marker === 0xe1 || // APP1 EXIF/XMP
      marker === 0xeb || // APP11 JUMBF/C2PA
      marker === 0xed || // APP13 Photoshop IRB
      marker === 0xfe // COM comment
    ) {
      const payload = decoder.decode(buf.subarray(offset + 4, segEnd));
      if (marker === 0xe1 && payload.startsWith("Exif")) {
        hasExif = true;
      }
      if (marker === 0xeb || /c2pa|jumb|contentauth/i.test(payload)) {
        hasC2pa = true;
      }
      for (const m of extractSoftwareMatches(payload)) {
        tags.add(m);
      }
    }

    offset = segEnd;
  }

  return { softwareTags: Array.from(tags), hasExif, hasC2pa };
}

function scanWebpMetadata(buf: Uint8Array): {
  softwareTags: string[];
  hasExif: boolean;
  hasC2pa: boolean;
} {
  const decoder = new TextDecoder("latin1");
  const tags = new Set<string>();
  let hasExif = false;
  let hasC2pa = false;

  let offset = 12;
  while (offset + 8 <= buf.byteLength) {
    const chunkId = decoder.decode(buf.subarray(offset, offset + 4));
    const chunkLen =
      (buf[offset + 4] |
        (buf[offset + 5] << 8) |
        (buf[offset + 6] << 16) |
        (buf[offset + 7] << 24)) >>>
      0;
    const dataStart = offset + 8;
    const dataEnd = Math.min(buf.byteLength, dataStart + chunkLen);

    if (chunkId === "EXIF" || chunkId === "XMP ") {
      if (chunkId === "EXIF") hasExif = true;
      const text = decoder.decode(buf.subarray(dataStart, dataEnd));
      if (/c2pa|jumb/i.test(text)) hasC2pa = true;
      for (const m of extractSoftwareMatches(text)) {
        tags.add(m);
      }
    }

    const paddedLen = chunkLen + (chunkLen % 2);
    offset = dataStart + paddedLen;
  }

  return { softwareTags: Array.from(tags), hasExif, hasC2pa };
}

/**
 * Validates size & magic bytes and checks container metadata fail-closed.
 * NEVER labels an image without metadata as authentic/verified — returns UNKNOWN.
 */
export function inspectMediaBuffer(buf: Uint8Array): MediaSignals {
  if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image size ${buf.byteLength} bytes violates 1B..${MAX_IMAGE_BYTES}B constraint`
    );
  }

  const format = detectImageFormat(buf);
  if (format === "UNKNOWN") {
    throw new Error("Unsupported image magic bytes (allowed: PNG, JPEG, WebP)");
  }

  const scan =
    format === "PNG"
      ? scanPngMetadata(buf)
      : format === "JPEG"
        ? scanJpegMetadata(buf)
        : scanWebpMetadata(buf);

  const detected =
    scan.softwareTags.length > 0 || scan.hasExif || scan.hasC2pa;

  if (detected) {
    const details: string[] = [];
    if (scan.softwareTags.length > 0) {
      details.push(`software markers: ${scan.softwareTags.join(", ")}`);
    }
    if (scan.hasExif) details.push("EXIF segment present");
    if (scan.hasC2pa) details.push("C2PA/JUMBF provenance marker present");

    return {
      status: "SIGNAL_DETECTED",
      format,
      byteLength: buf.byteLength,
      softwareTags: scan.softwareTags,
      hasExif: scan.hasExif,
      hasC2pa: scan.hasC2pa,
      note: `Container signals detected (${details.join("; ")}). Metadata alone never determines claim truth.`,
    };
  }

  return {
    status: "UNKNOWN",
    format,
    byteLength: buf.byteLength,
    softwareTags: [],
    hasExif: false,
    hasC2pa: false,
    note: "No EXIF, C2PA, or editing-software chunks observed. Social re-encoding and browser DOM edits leave no pixel/header markers.",
  };
}
