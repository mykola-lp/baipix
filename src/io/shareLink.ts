export const SHARE_HASH_PREFIX = '#share=';

/** Conservative URL length cap so shared links survive browsers, messengers, and link parsers. */
export const MAX_SHARE_URL_LENGTH = 32_768;

/** Cap decompressed payload size so a malformed or crafted link cannot exhaust tab memory. */
export const MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

const COMPRESSION_FORMAT: CompressionFormat = 'deflate-raw';
const BASE64_CHUNK_SIZE = 0x8000;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export type ShareUrlResult = { ok: true; url: string } | { ok: false; reason: 'tooLong'; length: number };

export function toBase64Url(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(encoded: string): Uint8Array {
  if (!encoded || !BASE64URL_RE.test(encoded) || encoded.length % 4 === 1) {
    throw new Error('Invalid share link encoding');
  }

  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readStreamBytes(stream: ReadableStream<Uint8Array>, maxBytes?: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (maxBytes !== undefined && total > maxBytes) {
        await reader.cancel();
        throw new Error('Share link payload exceeds maximum allowed size');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function compressText(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream(COMPRESSION_FORMAT));
  return readStreamBytes(stream);
}

async function decompressText(bytes: Uint8Array, maxBytes = MAX_DECOMPRESSED_BYTES): Promise<string> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream(COMPRESSION_FORMAT));
  const decompressed = await readStreamBytes(stream, maxBytes);
  return new TextDecoder().decode(decompressed);
}

export async function encodeShareUrl(
  json: string,
  baseUrl: string,
  maxLength = MAX_SHARE_URL_LENGTH,
): Promise<ShareUrlResult> {
  const compressed = await compressText(json);
  const encoded = toBase64Url(compressed);
  const cleanBase = baseUrl.split('#')[0];
  const url = `${cleanBase}${SHARE_HASH_PREFIX}${encoded}`;

  if (url.length > maxLength) {
    return { ok: false, reason: 'tooLong', length: url.length };
  }

  return { ok: true, url };
}

export function extractSharePayload(hash: string): string | null {
  if (!hash.startsWith(SHARE_HASH_PREFIX)) return null;
  const payload = hash.slice(SHARE_HASH_PREFIX.length);
  return payload || null;
}

export async function decodeSharePayload(
  payload: string,
  maxBytes = MAX_DECOMPRESSED_BYTES,
): Promise<string> {
  const bytes = fromBase64Url(payload);
  return decompressText(bytes, maxBytes);
}
