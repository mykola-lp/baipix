import { describe, expect, it } from 'vitest';
import { createDocument } from '../src/engine/document';
import { fileFromJson, fileToJson } from '../src/storage/fileFormat';
import {
  MAX_SHARE_URL_LENGTH,
  SHARE_HASH_PREFIX,
  decodeSharePayload,
  encodeShareUrl,
  extractSharePayload,
  fromBase64Url,
  toBase64Url,
} from '../src/io/shareLink';

describe('shareLink', () => {
  it('round-trips base64url bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 62, 63, 250, 251, 255]);
    const encoded = toBase64Url(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(fromBase64Url(encoded)).toEqual(bytes);
  });

  it('rejects invalid base64url strings', () => {
    expect(() => fromBase64Url('')).toThrow();
    expect(() => fromBase64Url('abc!')).toThrow();
    expect(() => fromBase64Url('a')).toThrow();
  });

  it('round-trips a single-board drawing through a share URL', async () => {
    const doc = createDocument('Sprite', 8, 8);
    doc.layers[0].pixels[0] = 0xff112233;
    const json = fileToJson([doc]);

    const result = await encodeShareUrl(json, 'https://baipix.app/app/#old');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.url.startsWith(`https://baipix.app/app/${SHARE_HASH_PREFIX}`)).toBe(true);
    const hash = result.url.slice(result.url.indexOf('#'));
    const payload = extractSharePayload(hash);
    expect(payload).not.toBeNull();

    const decodedJson = await decodeSharePayload(payload!);
    const opened = fileFromJson(decodedJson);
    expect(opened).toHaveLength(1);
    expect(opened[0].name).toBe('Sprite');
    expect(opened[0].layers[0].pixels[0]).toBe(0xff112233);
  });

  it('round-trips a multi-board file through a share URL', async () => {
    const boardA = createDocument('Idle', 4, 4);
    boardA.board = { file: 'file1', fileName: 'Hero', x: 0, y: 0 };
    const boardB = createDocument('Walk', 4, 4);
    boardB.board = { file: 'file1', fileName: 'Hero', x: 10, y: 0 };
    const json = fileToJson([boardA, boardB]);

    const result = await encodeShareUrl(json, 'https://baipix.app/app/');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const payload = extractSharePayload(result.url.slice(result.url.indexOf('#')));
    const opened = fileFromJson(await decodeSharePayload(payload!));
    expect(opened).toHaveLength(2);
    expect(opened[0].board?.fileName).toBe('Hero');
    expect(opened[0].name).toBe('Idle');
    expect(opened[1].name).toBe('Walk');
  });

  it('returns tooLong when the final URL exceeds the limit', async () => {
    const json = JSON.stringify({ data: 'x'.repeat(200) });
    const result = await encodeShareUrl(json, 'https://baipix.app/app/', 40);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('tooLong');
    expect(result.length).toBeGreaterThan(40);
    expect(MAX_SHARE_URL_LENGTH).toBeGreaterThan(1000);
  });

  it('rejects payloads that decompress past the maximum byte limit', async () => {
    const json = 'a'.repeat(4096);
    const result = await encodeShareUrl(json, 'https://baipix.app/app/');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const payload = extractSharePayload(result.url.slice(result.url.indexOf('#')));
    await expect(decodeSharePayload(payload!, 512)).rejects.toThrow(/maximum allowed size/i);
  });

  it('extractSharePayload returns null for unrelated or empty hashes', () => {
    expect(extractSharePayload('')).toBeNull();
    expect(extractSharePayload('#other=123')).toBeNull();
    expect(extractSharePayload('#share=')).toBeNull();
  });
});
