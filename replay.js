const MiB = 1024 ** 2;

async function inflate(bytes, format, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const output = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return output.subarray(0, length);
      if (length + value.length > limit) throw new Error('error.tooLarge');
      output.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
}

export async function decodeReplay(bytes) {
  if (bytes.length > 10 * MiB) throw new Error('replay.fileTooLarge');
  const zip = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = at => zip.getUint16(at, true);
  const u32 = at => zip.getUint32(at, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < Math.max(0, bytes.length - 65557)) throw new Error('error.invalidArchive');
  let entry = u32(end + 16);
  const count = u16(end + 10);
  if (count < 1 || count > 2) throw new Error('error.invalidArchive');
  let recording, metadata;
  for (let i = 0; i < count; i++) {
    if (u32(entry) !== 0x02014b50) throw new Error('error.invalidZip');
    const nameSize = u16(entry + 28);
    const name = new TextDecoder().decode(bytes.subarray(entry + 46, entry + 46 + nameSize));
    const isRecording = name === 'recording.btr';
    if (!isRecording && name !== 'metadata.properties') throw new Error('error.unknownZipEntry');
    const limit = isRecording ? 8 * MiB : MiB;
    const local = u32(entry + 42), size = u32(entry + 20), method = u16(entry + 10);
    if ((isRecording ? recording : metadata) || u32(local) !== 0x04034b50 || size > 10 * MiB ||
        u32(entry + 24) > limit || ![0, 8].includes(method)) throw new Error('error.invalidZipEntry');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + size > bytes.length) throw new Error('error.truncatedArchive');
    const data = bytes.subarray(start, start + size);
    const decoded = method === 8 ? await inflate(data, 'deflate-raw', limit) : data;
    if (decoded.length !== u32(entry + 24)) throw new Error('error.truncatedEntry');
    if (isRecording) recording = decoded;
    else metadata = decoded;
    entry += 46 + nameSize + u16(entry + 30) + u16(entry + 32);
  }
  if (!recording) throw new Error('error.missingRecording');
  const replay = readRecording(await inflate(recording, 'gzip', 16 * MiB));
  return {...replay, summary: readSummary(metadata)};
}

function readSummary(metadata) {
  const values = new Map();
  if (metadata) {
    for (const line of new TextDecoder('iso-8859-1').decode(metadata).split(/\r?\n/)) {
      const match = /^(axis|status|time|jumps|line\.\d+)=(.*)$/.exec(line);
      if (!match) continue;
      values.set(match[1], match[2].replace(/\\(?:u([\da-f]{4})|(.))/gi, (_, unicode, escaped) =>
        unicode ? String.fromCharCode(parseInt(unicode, 16)) : escaped));
    }
  }
  const time = Number(values.get('time')), jumps = Number(values.get('jumps'));
  return {
    axis: values.get('axis'),
    status: values.get('status'),
    time: Number.isFinite(time) && time >= 0 ? time : undefined,
    jumps: Number.isInteger(jumps) && jumps >= 0 ? jumps : undefined,
    details: [...values].filter(([key]) => key.startsWith('line.'))
      .sort(([a], [b]) => Number(a.slice(5)) - Number(b.slice(5))).slice(0, 256).map(([,value]) => value.slice(0, 512))
  };
}
function readRecording(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  const int = () => { const n = view.getInt32(offset); offset += 4; return n; };
  const float = () => { const n = view.getFloat32(offset); offset += 4; return n; };
  const double = () => { const n = view.getFloat64(offset); offset += 8; return n; };
  const bool = () => Boolean(view.getUint8(offset++));
  const readString = () => {
    const size = view.getUint16(offset);
    offset += 2;
    const end = offset + size;
    let value = '';
    while (offset < end) {
      const first = view.getUint8(offset++);
      if (first < 128) value += String.fromCharCode(first);
      else {
        const count = first < 224 ? 1 : 2;
        if (offset + count > end || first >= 240) throw new Error('error.invalidReplayText');
        let code = first & (count === 1 ? 31 : 15);
        for (let i = 0; i < count; i++) {
          const next = view.getUint8(offset++);
          if ((next & 192) !== 128) throw new Error('error.invalidReplayText');
          code = (code << 6) | (next & 63);
        }
        value += String.fromCharCode(code);
      }
    }
    return value;
  };
  if (int() !== 0x42545250) throw new Error('error.invalidHeader');
  const version = int(), truncated = bool(), frameCount = int(), blockCount = int();
  if (version < 1 || version > 7 || frameCount < 1 || frameCount > 12000 ||
      blockCount < 0 || blockCount > 48000) throw new Error('error.unsupportedFormat');
  const legacyPhase = version >= 4 && bool() && version < 5;
  let identity = {};
  if (version >= 2) {
    const [uuid, name, displayName, texture, , model] = Array.from({length: 6}, readString);
    identity = {name: uuid === '00000000-0000-0000-0000-000000000000' ? '' : (name || displayName), texture, model};
    offset += 16;
  }
  const frames = Array.from({length: frameCount}, () => {
    const x = double(), y = double(), z = double();
    const yaw = version >= 2 ? float() : 0, pitch = version >= 2 ? float() : 0;
    const frame = {x, y, z, yaw, pitch};
    if (!Object.values(frame).every(Number.isFinite) || Math.abs(x) > 30000000 ||
        Math.abs(z) > 30000000 || Math.abs(y) > 4096) throw new Error('error.invalidPosition');
    if (version >= 2) {
      frame.head = float(); frame.body = float(); frame.sneak = bool(); frame.ground = bool();
      frame.swing = float(); frame.walk = float(); frame.progress = float();
      frame.item = int(); frame.damage = int();
      if (![frame.head, frame.body, frame.swing, frame.walk, frame.progress].every(Number.isFinite)) {
        throw new Error('error.invalidAnimation');
      }
    }
    if (version >= 3 && bool()) {
      frame.inputs = Array.from({length: 9}, int);
      frame.velocity = Array.from({length: 3}, double);
      if (!frame.velocity.every(Number.isFinite)) throw new Error('error.invalidVelocity');
    }
    return frame;
  });
  const blocks = Array.from({length: blockCount}, () => {
    const x = int(), y = int(), z = int(), id = int(), meta = version > 1 ? int() : 0, tick = int();
    const placed = version >= 4 ? bool() : tick > 0;
    if (Math.abs(x) > 30000000 || Math.abs(z) > 30000000 || y < 0 || y > 255 ||
        id < 0 || id > 4095 || meta < 0 || meta > 15 || tick < 0 || tick >= frameCount) {
      throw new Error('error.invalidBlock');
    }
    return {x, y, z, id, meta, tick: legacyPhase && placed ? Math.max(0, tick - 1) : tick, placed};
  });
  if (version >= 6) {
    offset += 16;
    const biomes = int();
    if (biomes < 0 || biomes > 2048) throw new Error('error.invalidBiome');
    offset += biomes * 264;
    if (version === 6) {
      const messages = int();
      if (messages < 0 || messages > 256) throw new Error('error.invalidChat');
      for (let i = 0; i < messages; i++) { offset += 8; readString(); }
    }
  }
  if (offset !== bytes.length) throw new Error('error.invalidReplayLength');
  return {frames, blocks, truncated, version, legacyPhase, identity};
}
