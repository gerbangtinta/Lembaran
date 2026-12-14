/**
 * Zero-dependency raw deflate/inflate using the platform's native CompressionStream / DecompressionStream.
 * Falls back cleanly to STORE (method 0) on write if `deflate-raw` is unavailable.
 */

async function pipeThroughStream(
  data: Uint8Array,
  transform: TransformStream<Uint8Array, Uint8Array>,
): Promise<Uint8Array> {
  const writer = transform.writable.getWriter();
  const writePromise = writer.write(data).then(() => writer.close());

  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function supportsDeflateRaw(): boolean {
  return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
}

export async function deflateRaw(data: Uint8Array): Promise<{ bytes: Uint8Array; method: 0 | 8 }> {
  if (!supportsDeflateRaw() || data.byteLength < 64) {
    return { bytes: data, method: 0 };
  }
  try {
    const compressed = await pipeThroughStream(
      data,
      new CompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>,
    );
    if (compressed.byteLength < data.byteLength) {
      return { bytes: compressed, method: 8 };
    }
    return { bytes: data, method: 0 };
  } catch {
    return { bytes: data, method: 0 };
  }
}

export async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (!supportsDeflateRaw()) {
    throw new Error('DecompressionStream("deflate-raw") is not available in this runtime');
  }
  return pipeThroughStream(
    data,
    new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
}
