import { spawn } from 'child_process';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { ensureBinaries } from './binaries';

export interface AudioProcessOptions {
  format?: 'mp3' | 'wav' | 'flac' | 'm4a';
  quality?: '320' | '256' | '192' | '128';
  normalize?: boolean;
  trimSilence?: boolean;
}

const MIME_TYPES = { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4' };

/** Ejecuta ffmpeg y devuelve lo que cuenta por stderr (ahí escribe los datos del archivo). */
function runFfmpeg(ffmpegPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-nostats', ...args]);
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(stderr) : reject(new Error(`No se pudo convertir el audio (ffmpeg ${code}): ${stderr.slice(-250)}`))));
  });
}

/** Tramo que suena, sin el silencio del principio y del final. null si no hay nada que quitar. */
export function soundRange(ffmpegLog: string): { start: number; end: number } | null {
  const clock = ffmpegLog.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const total = clock ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : 0;
  const starts = Array.from(ffmpegLog.matchAll(/silence_start: (-?[\d.]+)/g), (m) => Number(m[1]));
  const ends = Array.from(ffmpegLog.matchAll(/silence_end: ([\d.]+)/g), (m) => Number(m[1]));
  if (!total || !starts.length) return null;
  const start = starts[0] < 0.1 ? Math.max(0, (ends[0] ?? total) - 0.05) : 0;
  const closing = starts[starts.length - 1];
  const reachesEnd = (ends[starts.length - 1] ?? total) > total - 0.2;
  const end = reachesEnd ? Math.min(total, closing + 0.3) : total;
  if (end - start < 1 || (start === 0 && end === total)) return null;
  return { start, end };
}

/** Pasa el audio al formato pedido, con los arreglos pedidos. MP3 a 320 sin nada más: tal cual. */
export async function processAudioBuffer(
  inputBuffer: Buffer,
  { format = 'mp3', quality = '320', normalize = false, trimSilence = false }: AudioProcessOptions,
): Promise<{ buffer: Buffer; format: string; mimeType: string }> {
  if (format === 'mp3' && quality === '320' && !normalize && !trimSilence) {
    return { buffer: inputBuffer, format, mimeType: MIME_TYPES.mp3 };
  }

  const { ffmpegPath } = await ensureBinaries();
  const base = path.join(os.tmpdir(), `dsp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const tmpIn = `${base}_in.mp3`;
  const tmpOut = `${base}_out.${format}`;
  try {
    await fs.promises.writeFile(tmpIn, inputBuffer);
    const filters: string[] = [];
    const output: string[] = [];
    if (trimSilence) {
      const range = soundRange(await runFfmpeg(ffmpegPath, ['-i', tmpIn, '-map', '0:a:0', '-af', 'silencedetect=noise=-50dB:d=0.5', '-f', 'null', '-']));
      if (range) filters.push(`atrim=start=${range.start.toFixed(3)}:end=${range.end.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
    }
    if (normalize) {
      filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
      // loudnorm entrega a 192 kHz: sin esto un WAV pesa cuatro veces más
      const info = await runFfmpeg(ffmpegPath, ['-i', tmpIn, '-map', '0:a:0', '-t', '0.1', '-f', 'null', '-']);
      output.push('-ar', info.match(/Audio:.*?(\d{4,6}) Hz/)?.[1] || '44100');
    }
    if (filters.length) output.unshift('-af', filters.join(','));
    if (format === 'wav') output.push('-codec:a', 'pcm_s16le');
    else if (format === 'flac') output.push('-codec:a', 'flac');
    else output.push('-codec:a', format === 'm4a' ? 'aac' : 'libmp3lame', '-b:a', `${quality}k`);

    // Solo el audio: la portada incrustada no cabe en todos los formatos
    await runFfmpeg(ffmpegPath, ['-y', '-i', tmpIn, '-map', '0:a:0', ...output, tmpOut]);
    return { buffer: await fs.promises.readFile(tmpOut), format, mimeType: MIME_TYPES[format] };
  } finally {
    await Promise.all([tmpIn, tmpOut].map((f) => fs.promises.unlink(f).catch(() => {})));
  }
}
