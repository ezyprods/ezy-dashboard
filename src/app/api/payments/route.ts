import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { findAndReadJsonFile, saveJsonFile } from '@/lib/drive';
import { DRIVE_ROOT_FOLDER_ID, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_CONFIG } from '@/lib/constants';
import { requireStudio } from '@/lib/routeAuth';
import type { Payment } from '@/types';

export const dynamic = 'force-dynamic';

const FILE = 'payments_db.json';
const readPayments = async () => (await findAndReadJsonFile<Payment[]>(FILE, DRIVE_ROOT_FOLDER_ID)) || [];
const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** Campos editables ya validados; un texto si algo no vale. */
function parseFields(body: Record<string, unknown>): Partial<Payment> | string {
  const out: Partial<Payment> = {};
  if (body.artistId !== undefined) {
    if (typeof body.artistId !== 'string' || !body.artistId) return 'Falta el artista';
    out.artistId = body.artistId;
  }
  if (body.projectId !== undefined) out.projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : undefined;
  if (body.amount !== undefined) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount)) return 'La cantidad no es válida';
    out.amount = amount;
  }
  if (body.concept !== undefined) out.concept = String(body.concept || '').trim();
  if (body.date !== undefined) {
    if (typeof body.date !== 'string' || Number.isNaN(Date.parse(body.date))) return 'La fecha no es válida';
    out.date = body.date;
  }
  if (body.status !== undefined) {
    if (!PAYMENT_STATUS_CONFIG[String(body.status)]) return 'El estado no es válido';
    out.status = body.status as Payment['status'];
  }
  if (body.method !== undefined) {
    if (!PAYMENT_METHOD_LABELS[String(body.method)]) return 'El método de pago no es válido';
    out.method = body.method as Payment['method'];
  }
  return out;
}

export async function GET() {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    return NextResponse.json({ payments: await readPayments() });
  } catch (error) {
    return fail(`No se pudieron leer los pagos: ${(error as Error).message}`, 500);
  }
}

export async function POST(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const fields = parseFields(await request.json());
    if (typeof fields === 'string') return fail(fields, 400);
    const { artistId, amount, date } = fields;
    if (!artistId || amount === undefined || !date) return fail('Faltan el artista, la cantidad o la fecha', 400);

    const payments = await readPayments();
    const now = new Date().toISOString();
    const payment: Payment = {
      status: 'pending', method: 'transfer', ...fields, artistId, amount, date, id: randomUUID(), createdAt: now, updatedAt: now,
    };
    await saveJsonFile(FILE, [...payments, payment], DRIVE_ROOT_FOLDER_ID);
    return NextResponse.json({ payment }, { status: 201 });
  } catch (error) {
    return fail(`No se pudo guardar el pago: ${(error as Error).message}`, 500);
  }
}

export async function PUT(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const body = await request.json();
    const fields = parseFields(body);
    if (typeof fields === 'string') return fail(fields, 400);
    const payments = await readPayments();
    const index = payments.findIndex(p => p.id === body.id);
    if (index === -1) return fail('Ese pago ya no existe', 404);
    payments[index] = { ...payments[index], ...fields, updatedAt: new Date().toISOString() };
    await saveJsonFile(FILE, payments, DRIVE_ROOT_FOLDER_ID);
    return NextResponse.json({ payment: payments[index] });
  } catch (error) {
    return fail(`No se pudo actualizar el pago: ${(error as Error).message}`, 500);
  }
}

export async function DELETE(request: Request) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const id = new URL(request.url).searchParams.get('id');
    const payments = await readPayments();
    const rest = payments.filter(p => p.id !== id);
    if (rest.length === payments.length) return fail('Ese pago ya no existe', 404);
    await saveJsonFile(FILE, rest, DRIVE_ROOT_FOLDER_ID);
    return NextResponse.json({ success: true });
  } catch (error) {
    return fail(`No se pudo eliminar el pago: ${(error as Error).message}`, 500);
  }
}
