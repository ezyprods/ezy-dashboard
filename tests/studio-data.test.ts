import { beforeAll, describe, expect, it, vi } from 'vitest';

const ROOT = 'root-folder';
let index: typeof import('@/lib/studioIndex');
let pulse: typeof import('@/lib/pulse');
let backup: typeof import('@/lib/backup');

beforeAll(async () => {
  vi.stubEnv('DRIVE_ROOT_FOLDER_ID', ROOT);
  vi.resetModules();
  [index, pulse, backup] = await Promise.all([import('@/lib/studioIndex'), import('@/lib/pulse'), import('@/lib/backup')]);
});

const folders = new Map([
  { id: 'a1', name: 'SAO', parent: ROOT },
  { id: 'p1', name: 'Single', parent: 'a1', modifiedTime: '2026-01-01' },
  { id: 'p2', name: 'EP', parent: 'a1', modifiedTime: '2026-05-01' },
  { id: 'b1', name: 'Bounces', parent: 'a1' },
  { id: 'deep', name: 'Voces', parent: 'p1' },
  { id: 'sys', name: '00_SISTEMA', parent: ROOT },
  { id: 'copias', name: 'copias', parent: 'sys' },
  { id: 'out', name: 'Fuera', parent: 'otro' },
].map(f => [f.id, f]));

describe('índice del estudio', () => {
  it('encuentra el artista de una carpeta y excluye lo interno y lo de fuera', () => {
    expect(index.artistOf('deep', folders)?.name).toBe('SAO');
    expect(index.artistOf('copias', folders)).toBeNull();
    expect(index.artistOf('out', folders)).toBeNull();
  });
  it('cuenta solo proyectos, el más reciente primero', () => {
    expect(index.projectsByArtist(folders).get('a1')?.map(p => p.name)).toEqual(['EP', 'Single']);
    expect(index.projectsByArtist(folders).has('sys')).toBe(false);
  });
  it('mapLimit respeta el orden y el máximo a la vez', async () => {
    let running = 0, peak = 0;
    const out = await index.mapLimit([1, 2, 3, 4, 5], 2, async n => { peak = Math.max(peak, ++running); await new Promise(r => setTimeout(r, 2)); running--; return n * 2; });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBe(2);
  });
});

describe('avisos de fechas', () => {
  const matrix = (dueDate: string, extra = {}) => ({
    artistId: 'a1', artistName: 'SAO',
    matrix: { id: 'm', name: 'M', productionGrid: { columns: [{ id: 'c', name: 'Mezcla', type: 'status' }], rows: [{ id: 'r', name: 'Tema', cells: { c: { status: 'todo', dueDate } } }] }, ...extra },
  });
  it('avisa de lo vencido y lo próximo, no de lo lejano ni lo terminado', () => {
    expect(pulse.dueAlerts([matrix('2026-12-21')], '2026-12-22')[0]).toMatchObject({ level: 'danger', text: 'Tema: Mezcla (SAO) venció ayer' });
    expect(pulse.dueAlerts([matrix('2026-12-22')], '2026-12-22')[0]).toMatchObject({ level: 'warning', text: 'Tema: Mezcla (SAO) vence hoy' });
    expect(pulse.dueAlerts([matrix('2027-01-22')], '2026-12-22')).toEqual([]);
    expect(pulse.dueAlerts([matrix('2026-12-21', { forceStatus: 'completed' })], '2026-12-22')).toEqual([]);
  });
});

describe('copia de datos', () => {
  it('incluye la raíz y los artistas, no el sistema ni lo de fuera', () => {
    expect(backup.dataPath(ROOT, folders)).toBe('');
    expect(backup.dataPath('p1', folders)).toBe('SAO/Single');
    expect(backup.dataPath('copias', folders)).toBeNull();
    expect(backup.dataPath('out', folders)).toBeNull();
  });
});
