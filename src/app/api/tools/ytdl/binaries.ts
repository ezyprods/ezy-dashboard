import fs from 'fs';
import path from 'path';
import os from 'os';
import zlib from 'zlib';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

const YTDLP_LINUX_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
const FFMPEG_LINUX_GZ_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-x64.gz';

const CACHE_STAMP = '20261224_v5';

/**
 * Descarga a un nombre provisional y lo renombra al terminar: si la función se corta a medias,
 * nunca queda un programa incompleto que rompa las siguientes descargas de esa instancia.
 */
async function fetchBinary(url: string, dest: string, gunzip = false): Promise<void> {
  const partial = `${dest}.${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const body = Readable.fromWeb(res.body as import('stream/web').ReadableStream);
      const out = fs.createWriteStream(partial, { mode: 0o755 });
      await (gunzip ? pipeline(body, zlib.createGunzip(), out) : pipeline(body, out));
      await fs.promises.rename(partial, dest);
      return;
    } catch (e) {
      await fs.promises.unlink(partial).catch(() => {});
      if (attempt >= 2) throw new Error(`No se pudo preparar ${path.basename(dest)}: ${(e as Error)?.message}`);
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
}

let cachedYtdlpPath: string | null = null;
let cachedFfmpegPath: string | null = null;
let binaryInitPromise: Promise<{ ytdlpPath: string; ffmpegPath: string }> | null = null;

export async function ensureBinaries(): Promise<{ ytdlpPath: string; ffmpegPath: string }> {
  if (cachedYtdlpPath && cachedFfmpegPath && fs.existsSync(cachedYtdlpPath) && fs.existsSync(cachedFfmpegPath)) {
    return { ytdlpPath: cachedYtdlpPath, ffmpegPath: cachedFfmpegPath };
  }

  if (binaryInitPromise) return binaryInitPromise;

  binaryInitPromise = (async () => {
    const isWin = os.platform() === 'win32';
    const tmpDir = /* turbopackIgnore: true */ os.tmpdir();

    // 1. Prepare yt-dlp binary
    let ytdlpPath: string;
    if (isWin) {
      const localExe = path.join(tmpDir, 'yt-dlp-test.exe');
      ytdlpPath = fs.existsSync(localExe) ? localExe : 'yt-dlp';
    } else {
      const tmpYtdlp = path.join(tmpDir, `yt-dlp-${CACHE_STAMP}`);
      if (!fs.existsSync(tmpYtdlp) || fs.statSync(tmpYtdlp).size < 1000000) {
        console.log('[ytdl/binaries] Downloading latest yt-dlp Linux binary...');
        await fetchBinary(YTDLP_LINUX_URL, tmpYtdlp);
      }
      ytdlpPath = tmpYtdlp;
    }

    // 2. Prepare FFmpeg binary
    let ffmpegPath: string;
    if (isWin) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const st = require('ffmpeg-static');
        ffmpegPath = (st as string) || 'ffmpeg';
      } catch {
        // yt-dlp's --ffmpeg-location needs a real path, not a bare command name
        ffmpegPath = 'ffmpeg';
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { execSync } = require('child_process');
          const found = String(execSync('where ffmpeg', { encoding: 'utf8' })).split(/\r?\n/)[0].trim();
          if (found) ffmpegPath = found;
        } catch {}
      }
    } else {
      const tmpFfmpeg = path.join(tmpDir, `ffmpeg-${CACHE_STAMP}`);
      if (!fs.existsSync(tmpFfmpeg) || fs.statSync(tmpFfmpeg).size < 10000000) {
        console.log('[ytdl/binaries] Downloading and decompressing Linux FFmpeg static binary...');
        await fetchBinary(FFMPEG_LINUX_GZ_URL, tmpFfmpeg, true);
      }
      ffmpegPath = tmpFfmpeg;
    }

    cachedYtdlpPath = ytdlpPath;
    cachedFfmpegPath = ffmpegPath;
    return { ytdlpPath, ffmpegPath };
  })();

  // A failed download (network glitch) must not poison every later call of this instance
  binaryInitPromise.catch(() => {
    binaryInitPromise = null;
  });

  return binaryInitPromise;
}

export async function ensureYtDlp(): Promise<string> {
  const { ytdlpPath } = await ensureBinaries();
  return ytdlpPath;
}

