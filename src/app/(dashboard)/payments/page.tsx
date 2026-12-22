'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, CreditCard, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { usePayments } from '@/lib/hooks/usePayments';
import { useArtists } from '@/lib/hooks/useArtists';
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_CONFIG } from '@/lib/constants';
import { customConfirm } from '@/lib/dialog';
import { cn, formatCurrency } from '@/lib/utils';
import type { Payment } from '@/types';

type Filter = 'all' | 'open' | 'paid';
const FILTERS: [Filter, string][] = [['all', 'Todos'], ['open', 'Por cobrar'], ['paid', 'Cobrados']];
const sum = (list: Payment[]) => list.reduce((total, p) => total + p.amount, 0);
const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

export default function PaymentsPage() {
  const { payments, isLoading, error, fetchPayments, updatePayment, deletePayment } = usePayments();
  const { artists } = useArtists();
  const [modal, setModal] = useState<{ open: boolean; payment: Payment | null }>({ open: false, payment: null });
  const [filter, setFilter] = useState<Filter>('all');

  const names = useMemo(() => new Map(artists.map(a => [a.id, a.name])), [artists]);
  const sorted = useMemo(() => [...payments].sort((a, b) => b.date.localeCompare(a.date)), [payments]);
  const paid = sorted.filter(p => p.status === 'paid');
  const open = sorted.filter(p => p.status !== 'paid');
  const visible = filter === 'paid' ? paid : filter === 'open' ? open : sorted;
  const year = String(new Date().getFullYear());

  const markPaid = async (payment: Payment) => {
    const result = await updatePayment(payment.id, { status: 'paid' });
    if (!result.success) toast.error(result.error || 'No se pudo actualizar el pago');
  };
  const remove = async (payment: Payment) => {
    if (!await customConfirm(`Se eliminará «${payment.concept || 'Pago'}» (${formatCurrency(payment.amount)}).`, 'Eliminar pago')) return;
    const result = await deletePayment(payment.id);
    if (result.success) toast.success('Pago eliminado');
    else toast.error(result.error || 'No se pudo eliminar el pago');
  };

  const totals = [
    { label: 'Por cobrar', value: sum(open), tone: 'text-warning' },
    { label: `Cobrado en ${year}`, value: sum(paid.filter(p => p.date.startsWith(year))), tone: 'text-success' },
    { label: 'Cobrado en total', value: sum(paid), tone: 'text-text-primary' },
  ];

  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <PaymentModal isOpen={modal.open} payment={modal.payment} onClose={() => setModal({ open: false, payment: null })} />
      <PageHeader
        title="Pagos"
        description="Lo que has cobrado y lo que falta por cobrar"
        actions={<Button onClick={() => setModal({ open: true, payment: null })} className="gap-2"><Plus className="w-4 h-4" /> Registrar pago</Button>}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {totals.map(t => (
          <div key={t.label} className="rounded-2xl p-4 md:p-5 bg-surface-elevated border border-border flex sm:block items-center justify-between">
            <p className="text-sm text-text-secondary">{t.label}</p>
            <p className={cn('text-xl md:text-2xl font-bold sm:mt-1 tabular-nums', t.tone)}>{formatCurrency(t.value)}</p>
          </div>
        ))}
      </div>

      {payments.length > 0 && (
        <div className="inline-flex p-0.5 rounded-xl bg-surface-elevated border border-border h-10">
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key} className={cn('px-3 rounded-lg text-xs font-semibold', filter === key ? 'bg-surface text-text-primary shadow-sm' : 'text-text-secondary')}>{label}</button>
          ))}
        </div>
      )}

      {isLoading && payments.length === 0 ? (
        <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-accent" /></div>
      ) : error ? (
        <div className="py-12 text-center rounded-2xl border border-border bg-surface-elevated">
          <p className="text-sm text-text-secondary mb-3">No se pudieron cargar los pagos.</p>
          <Button variant="outline" size="sm" onClick={() => fetchPayments(true)}>Reintentar</Button>
        </div>
      ) : visible.length === 0 ? (
        <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-border">
          <CreditCard className="w-8 h-8 mx-auto mb-3 text-text-secondary/50" />
          <p className="font-medium text-text-primary">{payments.length === 0 ? 'Aún no hay pagos registrados' : 'No hay pagos en este filtro'}</p>
          {payments.length === 0 && <p className="text-sm text-text-secondary mt-1">Registra un cobro o un anticipo y aparecerá aquí.</p>}
        </div>
      ) : (
        <ul className="rounded-2xl border border-border bg-surface-elevated divide-y divide-border/60 overflow-hidden">
          {visible.map(payment => {
            const status = PAYMENT_STATUS_CONFIG[payment.status] || PAYMENT_STATUS_CONFIG.pending;
            const name = names.get(payment.artistId);
            return (
              <li key={payment.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="font-semibold text-sm text-text-primary truncate">{payment.concept || 'Sin concepto'}</p>
                  <p className="text-xs text-text-secondary mt-0.5 truncate">
                    {name ? <Link href={`/artists/${payment.artistId}`} className="hover:text-accent">{name}</Link> : 'Artista eliminado'}
                    {' · '}{dateLabel(payment.date)}{' · '}{PAYMENT_METHOD_LABELS[payment.method] || 'Otro'}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-medium" style={{ backgroundColor: status.bgColor, color: status.color }}>{status.label}</span>
                <span className="font-bold text-text-primary tabular-nums w-24 text-right">{formatCurrency(payment.amount)}</span>
                <div className="flex items-center gap-1 ml-auto">
                  {payment.status !== 'paid' && (
                    <button type="button" onClick={() => markPaid(payment)} className="h-9 px-3 rounded-lg text-xs font-semibold text-success bg-success/10 hover:bg-success/20 inline-flex items-center gap-1.5"><Check className="w-3.5 h-3.5" /> Cobrado</button>
                  )}
                  <button type="button" onClick={() => setModal({ open: true, payment })} className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface" aria-label="Editar pago" title="Editar"><Pencil className="w-4 h-4" /></button>
                  <button type="button" onClick={() => remove(payment)} className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-text-secondary hover:text-error hover:bg-error/10" aria-label="Eliminar pago" title="Eliminar"><Trash2 className="w-4 h-4" /></button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
