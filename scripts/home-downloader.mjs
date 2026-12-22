// Programa del PC de casa: baja de YouTube lo que pide la web (ver src/app/api/tools/ytdl/home.ts).
// Arranca solo al iniciar sesión (tarea de Windows "Ezy Descargas").  Registro: home-downloader.log
import { drive as driveApi, auth } from '@googleapis/drive';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(root, 'scripts', 'home-downloader.log');
const log = (...a) => {
  const line = `${new Date().toISOString()} ${a.join(' ')}\n`;
  process.stdout.write(line);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1e6) fs.truncateSync(LOG);
    fs.appendFileSync(LOG, line);
  } catch {}
};

// Una sola copia en marcha a la vez
await new Promise((resolve) => net.createServer().once('error', () => process.exit(0)).listen(47831, '127.0.0.1', resolve));

process.loadEnvFile(path.join(root, '.env.local'));
const ROOT_ID = process.env.DRIVE_ROOT_FOLDER_ID;
if (!ROOT_ID) throw new Error('Falta DRIVE_ROOT_FOLDER_ID en .env.local');

const oauth = new auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
oauth.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN || process.env.GOOGLE_REFRESH_TOKEN });
const drive = driveApi({ version: 'v3', auth: oauth });

const shared = { supportsAllDrives: true };
const listShared = { supportsAllDrives: true, includeItemsFromAllDrives: true };
const list = async (q) => (await drive.files.list({ q: `${q} and trashed = false`, fields: 'files(id, name, createdTime, properties)', pageSize: 100, ...listShared })).data.files || [];
const remove = (fileId) => drive.files.delete({ fileId, ...shared }).catch(() => {});

async function ensureFolder(name, parent) {
  const [found] = await list(`'${parent}' in parents and name = '${name}' and mimeType = 'application/vnd.google-apps.folder'`);
  if (found) return found.id;
  return (await drive.files.create({ requestBody: { name, parents: [parent], mimeType: 'application/vnd.google-apps.folder' }, fields: 'id', ...shared })).data.id;
}

const run = (cmd, args, timeout) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 10e6 }, (err, stdout, stderr) =>
    err ? reject(new Error(stderr.split('\n').filter((l) => l.includes('ERROR')).pop() || err.message)) : resolve(stdout));
});

async function handle(folder, job) {
  const videoId = job.properties.videoId;
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId || '')) return remove(job.id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezy-'));
  try {
    log('descargando', videoId);
    const out = await run('yt-dlp', [
      '--no-warnings', '--no-playlist', '--js-runtimes', `node:${process.execPath}`,
      '-f', 'bestaudio/best', '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0',
      '--output', path.join(dir, 'a.%(ext)s'), '--print', 'after_move:EZYDUR=%(duration)s',
      `https://www.youtube.com/watch?v=${videoId}`,
    ], 100_000);
    const duration = out.match(/EZYDUR=([\d.]+)/)?.[1] || '';
    await drive.files.create({
      requestBody: { name: `${videoId}.mp3`, parents: [folder], properties: { kind: 'audio', videoId, duration } },
      media: { mimeType: 'audio/mpeg', body: fs.createReadStream(path.join(dir, 'a.mp3')) },
      fields: 'id', ...shared,
    });
    await remove(job.id);
    log('listo', videoId);
  } catch (e) {
    log('ERROR', videoId, e.message);
    await drive.files.update({ fileId: job.id, requestBody: { properties: { state: 'error', error: String(e.message).slice(0, 90) } }, ...shared }).catch(() => {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** YouTube cambia a menudo: yt-dlp se actualiza solo una vez al día. */
const update = () => run('python', ['-m', 'pip', 'install', '-U', '--quiet', 'yt-dlp[default]'], 180_000)
  .then(() => log('yt-dlp al día'), (e) => log('no se pudo actualizar yt-dlp:', e.message));

let folder = null;
let lastBeat = 0;
let lastDaily = 0;
const running = new Set();

async function tick() {
  folder ||= await ensureFolder('descargas-casa', await ensureFolder('00_SISTEMA', ROOT_ID));
  const now = Date.now();
  if (now - lastBeat > 30_000) {
    let [beat] = await list(`'${folder}' in parents and name = 'latido'`);
    const properties = { at: String(now) };
    if (beat) await drive.files.update({ fileId: beat.id, requestBody: { properties }, ...shared });
    else await drive.files.create({ requestBody: { name: 'latido', parents: [folder], properties }, fields: 'id', ...shared });
    lastBeat = now;
  }
  if (now - lastDaily > 86_400_000) {
    lastDaily = now;
    for (const f of await list(`'${folder}' in parents and name != 'latido'`)) {
      if (f.properties?.kind && now - Date.parse(f.createdTime) > 86_400_000) await remove(f.id);
    }
    if (!process.argv.includes('--no-update')) await update();
  }
  const jobs = await list(`'${folder}' in parents and properties has { key='state' and value='pending' }`);
  for (const job of jobs) {
    if (running.size >= 2 || running.has(job.id)) continue;
    running.add(job.id);
    handle(folder, job).finally(() => running.delete(job.id));
  }
}

// El puente del estudio de vídeo va en su propio proceso: si falla, las descargas siguen (y se vuelve a abrir)
const abrirPuente = () => {
  const p = spawn(process.execPath, [path.join(root, 'scripts', 'estudio-puente.mjs')], { cwd: root, windowsHide: true, stdio: 'ignore' });
  let visto = false;
  const otraVez = () => { if (!visto) { visto = true; setTimeout(abrirPuente, 300_000); } };
  p.once('error', otraVez).once('exit', otraVez);
};
abrirPuente();

log('en marcha');
for (;;) {
  try { await tick(); } catch (e) { log('error:', e.message); folder = null; await new Promise((r) => setTimeout(r, 15_000)); }
  await new Promise((r) => setTimeout(r, 3000));
}
