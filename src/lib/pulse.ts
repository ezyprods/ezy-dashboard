import { getDriveService } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { openCells, openChecklistItems } from '@/lib/matrixStats';
import { originStatus, SOFT_BYTES, HARD_BYTES } from '@/lib/originBudget';
import { listPosts } from '@/lib/instagram/store';
import { artistOf, findJsonFiles, listAllFolders, mapLimit, readJsonRef, type FolderInfo } from '@/lib/studioIndex';
import type { Payment } from '@/types';
import type { DashboardAlert, SystemStatus } from '@/types/pulse';

/** Avisos reales del panel de inicio y estado de los servicios. Solo lee de Drive. */

const TIME_ZONE = 'Europe/Madrid';
const DAY_MS = 86_400_000;
/** Vercel pausa la web al pasar de 10 GB en 30 días (plan gratuito). */
export const VERCEL_LIMIT_BYTES = 10e9;

const studioDay = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(t));

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

function dueText(days: number): string {
  if (days < -1) return `venció hace ${-days} días`;
  if (days === -1) return 'venció ayer';
  if (days === 0) return 'vence hoy';
  if (days === 1) return 'vence mañana';
  return `vence en ${days} días`;
}

interface GridMatrix { id?: string; name?: string; forceStatus?: string }

/** Fechas de las matrices activas: lo vencido y lo de los próximos `ahead` días. */
export function dueAlerts(matrices: { artistId: string; artistName: string; matrix: GridMatrix }[], today: string, ahead = 3): DashboardAlert[] {
  const out: (DashboardAlert & { days: number })[] = [];
  for (const { artistId, artistName, matrix } of matrices) {
    if (matrix.forceStatus === 'completed') continue;
    const items = [
      ...openCells(matrix).map(c => ({ key: `${c.rowId}-${c.colId}`, what: `${c.rowName}: ${c.colName}`, due: c.dueDate })),
      ...openChecklistItems(matrix).map(c => ({ key: `${c.rowId}-${c.colId}-${c.itemId}`, what: `${c.rowName}: ${c.text || c.colName}`, due: c.dueDate })),
    ];
    for (const item of items) {
      const due = item.due?.slice(0, 10);
      if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) continue;
      const days = daysBetween(today, due);
      if (days > ahead) continue;
      out.push({
        id: `due-${matrix.id}-${item.key}`,
        level: days < 0 ? 'danger' : 'warning',
        text: `${item.what} (${artistName}) ${dueText(days)}`,
        href: `/matrices?id=${encodeURIComponent(matrix.id || '')}&artist=${encodeURIComponent(artistId)}`,
        days,
      });
    }
  }
  return out.sort((a, b) => a.days - b.days).map(({ days: _days, ...alert }) => alert);
}

async function expiringAlerts(folders: Map<string, FolderInfo>): Promise<DashboardAlert[]> {
  const { data } = await getDriveService().files.list({
    q: "appProperties has { key='isTemporary' and value='true' } and trashed=false",
    fields: 'files(id, name, parents, appProperties)',
    pageSize: 200,
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
  });
  const now = Date.now();
  return (data.files || [])
    .map(f => ({ f, at: Number(f.appProperties?.expiresAt || 0), artist: artistOf(f.parents?.[0], folders) }))
    .filter(x => x.artist && x.at > now && x.at - now < 3 * DAY_MS)
    .sort((a, b) => a.at - b.at)
    .map(({ f, at, artist }) => {
      const days = daysBetween(studioDay(now), studioDay(at));
      const folder = f.parents?.[0];
      const params = new URLSearchParams({ tab: 'files', ...(folder && folder !== artist!.id ? { folderId: folder } : {}), fileId: f.id! });
      return {
        id: `exp-${f.id}`,
        level: 'warning' as const,
        text: `«${f.name}» (${artist!.name}) caduca ${days <= 0 ? 'hoy' : days === 1 ? 'mañana' : `en ${days} días`}`,
        href: `/artists/${artist!.id}?${params}`,
      };
    });
}

async function readDownloader(): Promise<SystemStatus['downloader']> {
  const refs = await findJsonFiles('estado-descargador.json');
  const ref = refs.values().next().value;
  const state = ref ? await readJsonRef<{ ok: boolean; checkedAt?: string; lastError?: string }>(ref) : null;
  return state ? { ok: state.ok !== false, checkedAt: state.checkedAt || null, error: state.lastError || null } : null;
}

export async function readSystemStatus(): Promise<SystemStatus> {
  const [origin, downloader] = await Promise.all([originStatus(), readDownloader().catch(() => null)]);
  return {
    vercel: { used: origin.used30, limit: VERCEL_LIMIT_BYTES, soft: SOFT_BYTES, hard: HARD_BYTES, level: origin.level, reopensOn: origin.reopensOn },
    downloader,
  };
}

export async function readPulse(): Promise<{ alerts: DashboardAlert[]; system: SystemStatus }> {
  const safe = <T,>(p: Promise<T>, fallback: T, what: string) => p.catch(err => {
    console.warn(`[pulse] ${what}:`, (err as Error)?.message);
    return fallback;
  });
  const folders = await listAllFolders();
  const [matrixRefs, paymentRefs, expiring, system, failedPosts] = await Promise.all([
    findJsonFiles('matrices.json'),
    safe(findJsonFiles('payments_db.json'), new Map(), 'pagos'),
    safe(expiringAlerts(folders), [], 'caducidades'),
    readSystemStatus(),
    safe(listPosts(['FAILED']), [], 'instagram'),
  ]);

  const matrices = (await mapLimit([...matrixRefs.values()], 10, async ref => {
    const artist = folders.get(ref.parent);
    if (!artist || artist.parent !== DRIVE_ROOT_FOLDER_ID) return [];
    const data = await readJsonRef<{ matrices?: GridMatrix[] }>(ref);
    return (Array.isArray(data?.matrices) ? data.matrices : []).map(matrix => ({ artistId: artist.id, artistName: artist.name, matrix }));
  })).flat();

  const alerts: DashboardAlert[] = [];
  if (failedPosts.length) {
    alerts.push({ id: 'ig-failed', level: 'danger', text: failedPosts.length === 1 ? 'Una publicación de Instagram ha fallado' : `${failedPosts.length} publicaciones de Instagram han fallado`, href: '/instagram' });
  }
  alerts.push(...dueAlerts(matrices, studioDay(Date.now())));
  alerts.push(...expiring);

  const paymentRef = paymentRefs.get(DRIVE_ROOT_FOLDER_ID);
  const payments = paymentRef ? await readJsonRef<Payment[]>(paymentRef) : null;
  const pending = (Array.isArray(payments) ? payments : []).filter(p => p.status !== 'paid');
  if (pending.length) {
    alerts.push({ id: 'payments', level: 'info', text: `${pending.length} ${pending.length === 1 ? 'cobro pendiente' : 'cobros pendientes'}`, href: '/payments' });
  }
  if (system.downloader && !system.downloader.ok) {
    alerts.push({ id: 'downloader', level: 'warning', text: 'El descargador de MP3 no está funcionando', href: '/settings?tab=system' });
  }
  if (system.vercel.level !== 'ok') {
    alerts.push({
      id: 'vercel',
      level: system.vercel.level === 'hard' ? 'danger' : 'warning',
      text: system.vercel.level === 'hard' ? 'Consumo de la web casi al límite: reproducción de archivos en pausa' : 'Consumo de la web alto: el descargador está en pausa',
      href: '/settings?tab=system',
    });
  }
  return { alerts, system };
}
