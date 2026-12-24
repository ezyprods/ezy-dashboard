/**
 * Convierte lo que graba browserRecorder.ts en el archivo final, dentro del navegador. Los codificadores
 * van con la propia web: no se pide nada a otras páginas (ffmpeg.wasm no arranca con el empaquetador de Next).
 */

export const RATE = 48_000;
export const CHANNELS = 2;
const FRAME_BYTES = CHANNELS * 4;

export interface Recording {
  /** Muestras en Float32 estéreo intercalado, 48 kHz. */
  pcm: Blob;
  startFrame: number;
  endFrame: number;
  peak: number;
}

export interface EncodeOptions {
  format?: string;
  quality?: string;
  normalize?: boolean;
  trimSilence?: boolean;
}

/** Lo grabado, de segundo en segundo: leer cada trozo deja respirar a la página. */
async function* read(rec: Recording, start: number, end: number, gain = 1): AsyncGenerator<Float32Array<ArrayBuffer>> {
  for (let at = start; at < end; at += RATE) {
    const chunk = new Float32Array(await rec.pcm.slice(at * FRAME_BYTES, Math.min(end, at + RATE) * FRAME_BYTES).arrayBuffer());
    if (gain !== 1) for (let i = 0; i < chunk.length; i++) chunk[i] = Math.max(-1, Math.min(1, chunk[i] * gain));
    yield chunk;
  }
}

/** YouTube baja las canciones fuertes: se devuelve el volumen, sin pasarse con las que son flojas de por sí. */
export const restoreGain = (peak: number) => (peak > 0 ? Math.min(2.6, 0.98 / peak) : 1);

const TARGET_LUFS = -16;
const PEAK_CEILING = 0.84; // -1,5 dB

/** Volumen percibido de la canción (norma BS.1770 / EBU R128, con sus dos puertas). null si es silencio. */
export async function measureLoudness(rec: Recording): Promise<number | null> {
  // Coeficientes de la norma para 48 kHz
  const stages = [
    { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] },
    { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] },
  ];
  const state = stages.map(() => new Float64Array(CHANNELS * 2));
  const hop = RATE / 10;
  const hops: number[] = [];
  let energy = 0;
  let count = 0;
  for await (const chunk of read(rec, rec.startFrame, rec.endFrame)) {
    for (let i = 0; i < chunk.length; i++) {
      const ch = i % CHANNELS;
      let x = chunk[i];
      for (let s = 0; s < stages.length; s++) {
        const { b, a } = stages[s];
        const z = state[s];
        const y = b[0] * x + z[ch * 2];
        z[ch * 2] = b[1] * x - a[0] * y + z[ch * 2 + 1];
        z[ch * 2 + 1] = b[2] * x - a[1] * y;
        x = y;
      }
      energy += x * x;
      if (ch === CHANNELS - 1 && ++count === hop) { hops.push(energy / hop); energy = 0; count = 0; }
    }
  }
  const blocks: number[] = [];
  for (let i = 3; i < hops.length; i++) blocks.push((hops[i] + hops[i - 1] + hops[i - 2] + hops[i - 3]) / 4);
  const lufs = (e: number) => -0.691 + 10 * Math.log10(e);
  const mean = (list: number[]) => list.reduce((sum, e) => sum + e, 0) / list.length;
  const heard = blocks.filter((e) => lufs(e) > -70);
  if (!heard.length) return null;
  const gate = lufs(mean(heard)) - 10;
  return lufs(mean(heard.filter((e) => lufs(e) > gate)));
}

/** Sin el silencio del principio y del final (por debajo de -50 dB). */
export async function soundLimits(rec: Recording, gain: number): Promise<[number, number]> {
  const level = 0.00316 / gain;
  let first = -1;
  let last = -1;
  let at = rec.startFrame;
  for await (const chunk of read(rec, rec.startFrame, rec.endFrame)) {
    for (let i = 0; i < chunk.length; i++) {
      if (Math.abs(chunk[i]) < level) continue;
      last = at + (i >> 1);
      if (first < 0) first = last;
    }
    at += chunk.length / CHANNELS;
  }
  if (first < 0) return [rec.startFrame, rec.endFrame];
  return [Math.max(rec.startFrame, first - Math.round(0.05 * RATE)), Math.min(rec.endFrame, last + Math.round(0.3 * RATE))];
}

export function wavHeader(frames: number): ArrayBuffer {
  const bytes = frames * CHANNELS * 2;
  const v = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, CHANNELS, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * CHANNELS * 2, true);
  v.setUint16(32, CHANNELS * 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, bytes, true);
  return v.buffer;
}

const toInt16 = (chunk: Float32Array) => {
  const out = new Int16Array(chunk.length);
  for (let i = 0; i < chunk.length; i++) out[i] = Math.round(chunk[i] * 32767);
  return out;
};

async function toWav(chunks: AsyncGenerator<Float32Array>, frames: number): Promise<Blob> {
  const parts: BlobPart[] = [wavHeader(frames)];
  for await (const chunk of chunks) parts.push(toInt16(chunk));
  return new Blob(parts, { type: 'audio/wav' });
}

async function toMp3(chunks: AsyncGenerator<Float32Array>, bitrate: 128 | 192 | 256 | 320): Promise<Blob> {
  const { createMp3Encoder } = await import('wasm-media-encoders');
  const encoder = await createMp3Encoder();
  encoder.configure({ sampleRate: RATE, channels: CHANNELS, bitrate });
  const parts: BlobPart[] = [];
  for await (const chunk of chunks) {
    const n = chunk.length / CHANNELS;
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let i = 0; i < n; i++) { left[i] = chunk[i * 2]; right[i] = chunk[i * 2 + 1]; }
    parts.push(new Uint8Array(encoder.encode([left, right])));
  }
  parts.push(new Uint8Array(encoder.finalize()));
  return new Blob(parts, { type: 'audio/mpeg' });
}

async function toFlacOrM4a(chunks: AsyncGenerator<Float32Array>, format: 'flac' | 'm4a', bitrate: number): Promise<Blob> {
  const { AudioSample, AudioSampleSource, BufferTarget, FlacOutputFormat, Mp4OutputFormat, Output } = await import('mediabunny');
  if (format === 'flac') (await import('@mediabunny/flac-encoder')).registerFlacEncoder();
  else (await import('@mediabunny/aac-encoder')).registerAacEncoder();
  const target = new BufferTarget();
  const output = new Output({ format: format === 'flac' ? new FlacOutputFormat() : new Mp4OutputFormat(), target });
  const source = new AudioSampleSource(format === 'flac' ? { codec: 'flac' } : { codec: 'aac', bitrate: bitrate * 1000 });
  output.addAudioTrack(source);
  await output.start();
  let at = 0;
  for await (const chunk of chunks) {
    const sample = format === 'flac'
      ? new AudioSample({ data: toInt16(chunk), format: 's16', numberOfChannels: CHANNELS, sampleRate: RATE, timestamp: at / RATE })
      : new AudioSample({ data: chunk, format: 'f32', numberOfChannels: CHANNELS, sampleRate: RATE, timestamp: at / RATE });
    await source.add(sample);
    sample.close();
    at += chunk.length / CHANNELS;
  }
  await output.finalize();
  return new Blob([target.buffer!], { type: format === 'flac' ? 'audio/flac' : 'audio/mp4' });
}

/** Convierte lo grabado al formato pedido, todo en este ordenador. */
export async function encodeRecording(rec: Recording, { format = 'mp3', quality = '320', normalize = false, trimSilence = false }: EncodeOptions): Promise<Blob> {
  const loudness = normalize ? await measureLoudness(rec) : null;
  const gain = loudness === null ? restoreGain(rec.peak) : Math.min(PEAK_CEILING / rec.peak, 10 ** ((TARGET_LUFS - loudness) / 20));
  const [start, end] = trimSilence ? await soundLimits(rec, gain) : [rec.startFrame, rec.endFrame];
  const chunks = read(rec, start, end, gain);
  if (format === 'wav') return toWav(chunks, end - start);
  if (format === 'flac' || format === 'm4a') return toFlacOrM4a(chunks, format, Number(quality) || 320);
  return toMp3(chunks, (Number(quality) || 320) as 320);
}
