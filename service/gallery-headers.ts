import type { FileHandle } from 'node:fs/promises';
import { GALLERY_MAX_IMAGE_DIMENSION, GALLERY_MAX_IMAGE_PIXELS } from '../shared/gallery';
import { ApiError } from './manager';

const METADATA_LIMIT = 1024 * 1024;
const MAX_CHUNKS = 4096;

function invalid(kind: string): never { throw new ApiError(400, `Invalid ${kind}`); }
function dimensions(width: number, height: number, kind: string) {
  if (!width || !height) invalid(kind);
  if (width > GALLERY_MAX_IMAGE_DIMENSION || height > GALLERY_MAX_IMAGE_DIMENSION ||
      width * height > GALLERY_MAX_IMAGE_PIXELS) throw new ApiError(413, `${kind} dimensions exceed the gallery limit`);
  return { width, height };
}

async function read(file: FileHandle, position: number, length: number, total: number, kind: string) {
  if (position < 0 || length < 0 || position + length > total) invalid(kind);
  const bytes = Buffer.allocUnsafe(length);
  let at = 0;
  while (at < length) {
    const result = await file.read(bytes, at, length - at, position + at);
    if (!result.bytesRead) invalid(kind);
    at += result.bytesRead;
  }
  return bytes;
}

export async function jpegHeader(file: FileHandle, total: number) {
  const kind = 'JPEG';
  const signature = await read(file, 0, 2, total, kind);
  if (signature[0] !== 0xff || signature[1] !== 0xd8) invalid(kind);
  let pos = 2;
  let count = 0;
  while (pos < total && pos < METADATA_LIMIT && count++ < MAX_CHUNKS) {
    if ((await read(file, pos++, 1, total, kind))[0] !== 0xff) invalid(kind);
    let marker: number;
    do {
      if (pos >= METADATA_LIMIT || count++ >= MAX_CHUNKS) invalid(kind);
      marker = (await read(file, pos++, 1, total, kind))[0]!;
    } while (marker === 0xff);
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) invalid(kind);
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) invalid(kind);
    const length = (await read(file, pos, 2, total, kind)).readUInt16BE(0);
    if (length < 2 || pos + length > total || pos + length > METADATA_LIMIT) invalid(kind);
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 11) invalid(kind);
      const bytes = await read(file, pos + 2, 6, total, kind);
      if (bytes[0] !== 8) invalid(kind);
      const components = bytes[5]!;
      if (!components || length !== 8 + 3 * components) invalid(kind);
      return dimensions(bytes.readUInt16BE(3), bytes.readUInt16BE(1), kind);
    }
    // Reject unsupported frame types rather than accepting their metadata.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) invalid(kind);
    pos += length;
  }
  return invalid(kind);
}

export async function webpHeader(file: FileHandle, total: number) {
  const kind = 'WebP';
  const header = await read(file, 0, 12, total, kind);
  if (header.toString('latin1', 0, 4) !== 'RIFF' || header.toString('latin1', 8, 12) !== 'WEBP' ||
      header.readUInt32LE(4) + 8 !== total) invalid(kind);
  let pos = 12, count = 0, canvas: { width: number; height: number } | undefined;
  let frame: { width: number; height: number } | undefined;
  while (pos < total && count++ < MAX_CHUNKS) {
    const chunk = await read(file, pos, 8, total, kind);
    const type = chunk.toString('latin1', 0, 4), length = chunk.readUInt32LE(4);
    const start = pos + 8, end = start + length + (length & 1);
    if (end > total) invalid(kind);
    if (type === 'ANIM' || type === 'ANMF') invalid(kind);
    if (type === 'VP8X') {
      if (pos !== 12 || length !== 10 || canvas) invalid(kind);
      const data = await read(file, start, 10, total, kind);
      if ((data[0]! & 0xc3) !== 0 || data[1] || data[2] || data[3]) invalid(kind);
      canvas = dimensions(1 + data.readUIntLE(4, 3), 1 + data.readUIntLE(7, 3), kind);
    } else if (type === 'VP8 ' || type === 'VP8L') {
      if (frame) invalid(kind);
      if (type === 'VP8 ') {
        if (length < 10) invalid(kind);
        const data = await read(file, start, 10, total, kind);
        if ((data[0]! & 1) !== 0 || data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) invalid(kind);
        frame = dimensions(data.readUInt16LE(6) & 0x3fff, data.readUInt16LE(8) & 0x3fff, kind);
      } else {
        if (length < 5) invalid(kind);
        const data = await read(file, start, 5, total, kind);
        if (data[0] !== 0x2f || (data[4]! & 0xe0) !== 0) invalid(kind);
        const bits = data.readUInt32LE(1);
        frame = dimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, kind);
      }
    }
    pos = end;
  }
  if (pos !== total || !frame || (canvas && (canvas.width !== frame.width || canvas.height !== frame.height))) invalid(kind);
  return frame;
}
