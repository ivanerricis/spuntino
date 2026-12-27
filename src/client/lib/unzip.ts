/**
 * The few files wanted from a ZIP archive, read with what the browser has. Only the index and those files are
 * read, so an archive with everything else of a Google account in it is no problem.
 */
const END = 0x06054b50;
const ENTRY = 0x02014b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;

const view = async (blob: Blob) => new DataView(await blob.arrayBuffer());

export async function unzip(
  file: Blob,
  wanted: (name: string) => boolean,
  maxBytes: number,
): Promise<{ name: string; text: string }[]> {
  const tail = await view(file.slice(Math.max(0, file.size - END_SIZE - MAX_COMMENT)));
  let end = tail.byteLength - END_SIZE;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('not a zip');

  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const index = await view(file.slice(start, start + size));
  const files: { name: string; text: string }[] = [];
  for (let at = 0; at + 46 <= index.byteLength && index.getUint32(at, true) === ENTRY;) {
    const method = index.getUint16(at + 10, true);
    const packed = index.getUint32(at + 20, true);
    const unpacked = index.getUint32(at + 24, true);
    const nameLength = index.getUint16(at + 28, true);
    const offset = index.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, nameLength));
    at += 46 + nameLength + index.getUint16(at + 30, true) + index.getUint16(at + 32, true);
    if (!wanted(name) || unpacked > maxBytes || (method !== 0 && method !== 8)) continue;

    // The file's own header repeats the name and may have other extra fields: the data starts after them.
    const local = await view(file.slice(offset, offset + 30));
    const from = offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    const data = file.slice(from, from + packed);
    files.push({ name, text: method === 0 ? await data.text() : await inflate(data, maxBytes) });
  }
  return files;
}

/** Stops at `maxBytes` whatever the index says. */
async function inflate(data: Blob, maxBytes: number): Promise<string> {
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoder = new TextDecoder();
  let text = '';
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    read += value.byteLength;
    if (read > maxBytes) {
      await reader.cancel();
      return '';
    }
    text += decoder.decode(value, { stream: true });
  }
}
