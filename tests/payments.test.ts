import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Payment } from '@/types';

let db: Payment[] | null = null;
let failRead = false;
const save = vi.fn(async (_name: string, data: unknown) => { db = structuredClone(data) as Payment[]; });
vi.mock('@/lib/routeAuth', () => ({ requireStudio: async () => null }));
vi.mock('@/lib/drive', () => ({
  findAndReadJsonFile: async () => { if (failRead) throw new Error('Drive no responde'); return structuredClone(db); },
  saveJsonFile: (name: string, data: unknown) => save(name, data),
}));
import { DELETE, GET, POST, PUT } from '@/app/api/payments/route';

const req = (method: string, body?: unknown, query = '') =>
  new Request(`http://localhost/api/payments${query}`, { method, body: body ? JSON.stringify(body) : undefined });
const nuevo = { artistId: 'a1', amount: 120.5, concept: ' Mezcla ', date: '2026-12-22', status: 'pending', method: 'bizum' };

beforeEach(() => { db = null; failRead = false; save.mockClear(); });

describe('pagos', () => {
  it('crea, edita y elimina sin tocar los demás', async () => {
    const a = (await (await POST(req('POST', nuevo))).json()).payment as Payment;
    const b = (await (await POST(req('POST', { ...nuevo, amount: 50 }))).json()).payment as Payment;
    expect(a).toMatchObject({ amount: 120.5, concept: 'Mezcla', method: 'bizum' });

    const edited = await PUT(req('PUT', { id: a.id, status: 'paid' }));
    expect((await edited.json()).payment).toMatchObject({ id: a.id, amount: 120.5, status: 'paid', createdAt: a.createdAt });
    expect(db).toHaveLength(2);

    expect((await DELETE(req('DELETE', undefined, `?id=${a.id}`))).status).toBe(200);
    expect(db).toEqual([b]);
    expect((await (await GET()).json()).payments).toEqual([b]);
  });
  it('rechaza datos que no valen sin guardar nada', async () => {
    for (const bad of [{ amount: 'x' }, { artistId: '' }, { date: 'ayer' }, { status: 'raro' }, { method: 'trueque' }]) {
      expect((await POST(req('POST', { ...nuevo, ...bad }))).status).toBe(400);
    }
    expect((await DELETE(req('DELETE', undefined, '?id=nada'))).status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });
  it('si Drive falla al leer, no guarda encima', async () => {
    failRead = true;
    expect((await POST(req('POST', nuevo))).status).toBe(500);
    expect(save).not.toHaveBeenCalled();
  });
});
