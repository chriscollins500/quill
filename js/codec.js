// Classic script for offline file:// use and Node-based interoperability tests.
(() => {
  'use strict';

  const MiB = 1024 * 1024;
  const limits = Object.freeze({
    png: 64 * MiB, side: 16384, pixels: 32 * MiB, chunks: 65536,
    json: 8 * MiB, charx: 128 * MiB, expanded: 128 * MiB,
    entry: 64 * MiB, entries: 1024, path: 1024,
  });

  const utf8 = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function checkBytes(bytes, limit, label) {
    check(bytes instanceof Uint8Array, label + ' must be bytes.');
    check(bytes.length <= limit, label + ' exceeds ' + (limit / MiB) + ' MiB.');
  }

  function serialize(card) {
    check(isObject(card), 'Expected a character card object.');
    const bytes = utf8.encode(JSON.stringify(card));
    checkBytes(bytes, limits.json, 'Card JSON');
    return bytes;
  }

  function parseCard(bytes) {
    checkBytes(bytes, limits.json, 'Card JSON');
    let card;
    try {
      card = JSON.parse(decoder.decode(bytes));
    } catch {
      throw new Error('Card data must be valid UTF-8 JSON.');
    }
    check(isObject(card), 'Expected a JSON object for this card.');
    return card;
  }

  // PNG chunks and ZIP entries use the same CRC-32, with opposite byte order.
  const table = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
    return i;
  });

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeBase64(bytes) {
    if (bytes.toBase64) return bytes.toBase64();
    // Use whole triples so only the final block can require padding.
    const blocks = [];
    for (let i = 0; i < bytes.length; i += 24576) {
      blocks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
    }
    return blocks.join('');
  }

  function decodeBase64(bytes, limit) {
    check(bytes.length <= 4 * Math.ceil(limit / 3) + 1024, 'Encoded PNG metadata is too large.');
    try {
      const text = decoder.decode(bytes);
      if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
      const raw = atob(text);
      const decoded = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) decoded[i] = raw.charCodeAt(i);
      return decoded;
    } catch {
      throw new Error('Invalid base64 in the PNG character data.');
    }
  }

  function validatePath(path) {
    check(typeof path === 'string' && path.length <= limits.path &&
      !/[\x00-\x1f\x7f\\:]/.test(path) &&
      path.split('/').every(part => part.trim() && part.trim() !== '.' && part.trim() !== '..'),
      'Unsafe embedded file path. Use a relative path with forward slashes.');
    const name = utf8.encode(path);
    check(name.length <= limits.path && decoder.decode(name) === path, 'Invalid or long embedded file path.');
    return name;
  }

  const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const assetPrefix = 'chara-ext-asset_:';

  function scanPng(bytes, visit) {
    checkBytes(bytes, limits.png, 'PNG');
    check(signature.every((byte, i) => bytes[i] === byte), 'This is not a PNG image.');
    const data = view(bytes);
    let width, height, pixels = 0, chunks = 0;
    for (let offset = 8; offset + 12 <= bytes.length;) {
      check(++chunks <= limits.chunks, 'Too many PNG chunks.');
      const size = data.getUint32(offset);
      const start = offset + 8;
      const end = start + size;
      check(end + 4 <= bytes.length, 'Truncated PNG chunk.');
      const type = String.fromCharCode(...bytes.subarray(offset + 4, start));
      check(/^[A-Za-z]{4}$/.test(type), 'Invalid PNG chunk type.');
      check(data.getUint32(end) === crc32(bytes.subarray(offset + 4, end)),
        'PNG checksum failed for ' + type + '.');
      if (type === 'IHDR') {
        check(offset === 8 && size === 13, 'Invalid PNG header.');
        width = data.getUint32(start);
        height = data.getUint32(start + 4);
        check(width > 0 && height > 0 && width <= limits.side && height <= limits.side &&
          width * height <= limits.pixels, 'Invalid PNG dimensions or image exceeds the 32 MP limit.');
      } else {
        check(width, 'PNG is missing its header.');
      }
      if (type === 'IDAT') pixels += size;
      let keyword = '';
      let value;
      if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
        const body = bytes.subarray(start, end);
        const separator = body.indexOf(0);
        check(separator > 0 && separator <= limits.path + assetPrefix.length, 'Invalid PNG text keyword.');
        keyword = String.fromCharCode(...body.subarray(0, separator));
        value = body.subarray(separator + 1);
        if (type === 'tEXt') check(!value.includes(0), 'Invalid null byte in PNG text.');
      }
      visit(type, keyword, value, bytes.subarray(offset, end + 4));
      offset = end + 4;
      if (type === 'IEND') {
        check(!size && pixels && offset === bytes.length, 'Invalid or incomplete PNG image.');
        return { width, height };
      }
    }
    throw new Error('Truncated PNG image.');
  }

  function readPng(bytes, { verifyExport = false, inspectFallback = false } = {}) {
    const files = new Map();
    const payloads = new Map();
    const dimensions = scanPng(bytes, (type, key, value) => {
      if (type !== 'tEXt') return;
      const lower = key.toLowerCase();
      if ((lower === 'chara' || lower === 'ccv3') && !payloads.has(lower)) {
        payloads.set(lower, value);
      } else if (!verifyExport && key.startsWith(assetPrefix)) {
        const name = key.slice(assetPrefix.length);
        validatePath(name);
        check(!files.has(name) && files.size < limits.entries, 'Duplicate or excessive PNG attachments.');
        files.set(name, decodeBase64(value, limits.entry));
      }
    });
    // SillyTavern always prefers the first ccv3, even when chara appeared earlier.
    const keyword = payloads.has('ccv3') ? 'ccv3' : payloads.has('chara') ? 'chara' : null;
    const card = keyword ? parseCard(decodeBase64(payloads.get(keyword), limits.json)) : null;
    if (verifyExport) {
      check(keyword === 'ccv3' && payloads.has('chara'), 'PNG export needs both V3 and V2 data.');
      const legacy = parseCard(decodeBase64(payloads.get('chara'), limits.json));
      return { card, legacy };
    }
    const result = { card, keyword, files, ...dimensions };
    // An unrelated, broken fallback cannot invalidate an authoritative V3
    // payload. Strict verification above still requires both valid chunks.
    if (inspectFallback && keyword === 'ccv3' && payloads.has('chara')) {
      try {
        result.legacy = parseCard(decodeBase64(payloads.get('chara'), limits.json));
      } catch {
        result.legacy = null;
      }
    }
    return result;
  }

  function textChunk(key, bytes) {
    const payload = utf8.encode('tEXt' + key + '\0' + encodeBase64(bytes));
    const chunk = new Uint8Array(8 + payload.length);
    view(chunk).setUint32(0, payload.length - 4);
    chunk.set(payload, 4);
    view(chunk).setUint32(4 + payload.length, crc32(payload));
    return chunk;
  }

  function writePng(bytes, v2, v3, { stripMetadata = false, keepAsset = () => true, attachments } = {}) {
    const parts = [signature];
    const retained = new Set();
    scanPng(bytes, (type, key, value, chunk) => {
      if (['chara', 'ccv3'].includes(key.toLowerCase())) return;
      if (key.startsWith(assetPrefix)) {
        const path = key.slice(assetPrefix.length);
        if (!keepAsset(path)) return;
        retained.add(path);
      }
      if (stripMetadata && (type === 'tIME' || type === 'eXIf' ||
        (key && !key.startsWith(assetPrefix)))) return;
      if (type === 'IEND') {
        if (attachments) {
          check(attachments instanceof Map && attachments.size + retained.size <= limits.entries,
            'Excessive PNG attachments.');
          let size = parts.reduce((n, part) => n + part.length, chunk.length);
          for (const [path, data] of attachments) {
            validatePath(path);
            checkBytes(data, limits.entry, 'PNG attachment');
            const name = assetPrefix + path;
            check(!retained.has(path) && name.length <= 79 && /^[ -~]+$/.test(name),
              'Duplicate or unsupported PNG attachment name.');
            size += 13 + name.length + Math.ceil(data.length / 3) * 4;
            check(size <= limits.png, 'PNG attachments exceed the 64 MiB output limit.');
            parts.push(textChunk(name, data));
          }
        }
        if (v2 != null) parts.push(textChunk('chara', serialize(v2)));
        if (v3 != null) parts.push(textChunk('ccv3', serialize(v3)));
      }
      parts.push(chunk);
    });
    const length = parts.reduce((n, part) => n + part.length, 0);
    check(parts.length - 1 <= limits.chunks && length <= limits.png, 'Exported PNG exceeds size limits.');
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      result.set(part, offset);
      offset += part.length;
    }
    return result;
  }

  const LOCAL = 0x04034b50;
  const CENTRAL = 0x02014b50;
  const END = 0x06054b50;
  const DESCRIPTOR = 0x08074b50;

  // Read and check the complete directory and all local ranges before inflating any entry.
  function zipDirectory(bytes) {
    checkBytes(bytes, limits.charx, 'CHARX archive');
    const data = view(bytes);
    const u16 = i => data.getUint16(i, true);
    const u32 = i => data.getUint32(i, true);
    let end = bytes.length - 22;
    const earliest = Math.max(0, end - 65535);
    while (end >= earliest && (u32(end) !== END || end + 22 + u16(end + 20) !== bytes.length)) end--;
    check(end >= earliest, 'Missing ZIP directory. Choose a valid CHARX archive.');
    const count = u16(end + 10);
    check(!u32(end + 4) && u16(end + 8) === count, 'Split ZIP archives are not supported.');
    check(count > 0 && count <= limits.entries, 'Expected 1 to 1,024 CHARX entries.');
    // Derive the leading prefix from the directory, even if a thumbnail contains PK bytes.
    const central = end - u32(end + 12);
    const prefix = central - u32(end + 16);
    check(prefix >= 0, 'Invalid ZIP directory location or unsupported ZIP64 archive.');

    const entries = [];
    const names = new Set();
    let offset = central, expanded = 0;
    for (let i = 0; i < count; i++) {
      check(offset + 46 <= end && u32(offset) === CENTRAL, 'Invalid ZIP directory entry.');
      const flags = u16(offset + 8);
      const method = u16(offset + 10);
      const crc = u32(offset + 16);
      const compressed = u32(offset + 20);
      const size = u32(offset + 24);
      const nameSize = u16(offset + 28);
      const local = prefix + u32(offset + 42);
      const kind = u32(offset + 38) >>> 28;
      const next = offset + 46 + nameSize + u16(offset + 30) + u16(offset + 32);
      check(!u16(offset + 34) && next <= end && nameSize <= limits.path, 'Invalid ZIP entry layout.');
      check((flags & ~0x080e) === 0, 'Encrypted or unsupported ZIP flags.');
      check(method === 0 || method === 8, 'Only STORE and DEFLATE archives are supported.');
      check(method !== 0 || compressed === size, 'Inconsistent ZIP stored size.');
      const rawName = bytes.subarray(offset + 46, offset + 46 + nameSize);
      const name = decoder.decode(rawName);
      check(utf8.encode(name).length === nameSize, 'Invalid UTF-8 archive path.');
      const directory = name.endsWith('/');
      check((kind === 0 || kind === (directory ? 4 : 8)) && (!directory || !size),
        'Links and special ZIP entries are not supported.');
      validatePath(directory ? name.slice(0, -1) : name);
      check(!names.has(name), 'Duplicate CHARX file path.');
      names.add(name);
      expanded += size;
      check(size <= (name === 'card.json' ? limits.json : limits.entry) && expanded <= limits.expanded,
        'Expanded CHARX content exceeds size limits.');

      check(local + 30 <= central && u32(local) === LOCAL &&
        u16(local + 6) === flags && u16(local + 8) === method && u16(local + 26) === nameSize,
        'Invalid or mismatched ZIP local header.');
      const start = local + 30 + nameSize + u16(local + 28);
      let stop = start + compressed;
      check(stop <= central && rawName.every((byte, j) => bytes[local + 30 + j] === byte),
        'Truncated or mismatched ZIP entry.');
      const matches = p => p + 12 <= central && u32(p) === crc &&
        u32(p + 4) === compressed && u32(p + 8) === size;
      if (flags & 8) {
        if (!matches(stop)) {
          check(stop + 16 <= central && u32(stop) === DESCRIPTOR && matches(stop + 4),
            'Invalid ZIP data descriptor.');
          stop += 4;
        }
        stop += 12;
      } else {
        check(matches(local + 14), 'Mismatched ZIP entry sizes or checksum.');
      }
      entries.push({ name, local, start, stop, compressed, size, crc, method, directory });
      offset = next;
    }
    check(offset === end, 'Invalid ZIP directory length.');
    const ranges = [...entries].sort((a, b) => a.local - b.local);
    for (let i = 1; i < ranges.length; i++) {
      check(ranges[i - 1].stop <= ranges[i].local, 'Overlapping ZIP entries.');
    }
    return entries;
  }

  async function inflate(bytes, size) {
    let inflater;
    try {
      inflater = new DecompressionStream('deflate-raw');
    } catch {
      throw new Error('This browser cannot open compressed CHARX files. Try a current browser.');
    }
    // Small input slices also limit queued output when an entry lies about its size.
    let position = 0;
    const source = new ReadableStream({
      pull(controller) {
        if (position >= bytes.length) return controller.close();
        controller.enqueue(bytes.subarray(position, position + 4096));
        position += 4096;
      },
    });
    const reader = source.pipeThrough(inflater).getReader();
    const result = new Uint8Array(size);
    let used = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        check(used + value.length <= size, 'Expanded ZIP entry exceeds its declared size.');
        result.set(value, used);
        used += value.length;
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw new Error('Invalid compressed CHARX data. ' + error.message);
    } finally {
      reader.releaseLock();
    }
    check(used === size, 'Truncated compressed ZIP entry.');
    return result;
  }

  async function readZip(bytes, { cardOnly = false, charx = false } = {}) {
    const entries = zipDirectory(bytes);
    if (charx) check(entries.some(e => e.name === 'card.json'), 'Expected card.json at the root of the CHARX archive.');
    const files = new Map();
    let card;
    for (const entry of entries) {
      // Metadata verification of a local export should not duplicate 128 MiB of artwork.
      if (cardOnly && entry.name !== 'card.json') continue;
      const packed = bytes.subarray(entry.start, entry.start + entry.compressed);
      const content = entry.method === 8 ? await inflate(packed, entry.size) : new Uint8Array(packed);
      check(crc32(content) === entry.crc, 'CHARX checksum failed for ' + entry.name + '.');
      if (charx && entry.name === 'card.json') card = parseCard(content);
      else if (!entry.directory) files.set(entry.name, content);
    }
    return charx ? { card, files } : files;
  }

  async function readCharx(bytes, {cardOnly = false} = {}) {
    return readZip(bytes, {charx: true, cardOnly});
  }

  async function writeCharx(card, files = new Map()) {
    check(files instanceof Map && files.size < limits.entries, 'Too many CHARX files. Use at most 1,023 attachments.');
    check(!files.has('card.json'), 'card.json is reserved for the character.');
    return writeZip(new Map([['card.json', serialize(card)], ...files]), true);
  }

  function writeZip(files, charx = false) {
    check(files instanceof Map && files.size > 0 && files.size <= limits.entries, 'Invalid ZIP entry count.');
    let total = 22;
    const entries = [...files].map(([path, bytes]) => {
      const name = validatePath(path);
      checkBytes(bytes, charx ? limits.entry : limits.charx, charx ? 'CHARX file' : 'ZIP file');
      total += 30 + 46 + 2 * name.length + bytes.length;
      check(total <= limits.charx, charx ? 'Exported CHARX exceeds 128 MiB.' : 'Exported ZIP exceeds 128 MiB.');
      return { name, bytes };
    });

    // STORE avoids recompressing artwork and makes output deterministic.
    const result = new Uint8Array(total);
    const data = view(result);
    const set16 = (i, value) => data.setUint16(i, value, true);
    const set32 = (i, value) => data.setUint32(i, value, true);
    let offset = 0;
    for (const entry of entries) {
      const { name, bytes } = entry;
      entry.local = offset;
      set32(offset, LOCAL);
      set16(offset + 4, 20);
      set16(offset + 6, 0x800); // UTF-8
      set16(offset + 12, 0x21); // 1980-01-01
      set32(offset + 14, crc32(bytes));
      set32(offset + 18, bytes.length);
      set32(offset + 22, bytes.length);
      set16(offset + 26, name.length);
      result.set(name, offset + 30);
      result.set(bytes, offset + 30 + name.length);
      offset += 30 + name.length + bytes.length;
    }
    const central = offset;
    for (const { name, local } of entries) {
      set32(offset, CENTRAL);
      set16(offset + 4, 20);
      result.set(result.subarray(local + 4, local + 30), offset + 6);
      set32(offset + 42, local);
      result.set(name, offset + 46);
      offset += 46 + name.length;
    }
    set32(offset, END);
    set16(offset + 8, entries.length);
    set16(offset + 10, entries.length);
    set32(offset + 12, offset - central);
    set32(offset + 16, central);
    return result;
  }

  globalThis.CardCodec = Object.freeze({ limits, readPng, writePng, readCharx, writeCharx, writeZip, readZip, validatePath });
})();
