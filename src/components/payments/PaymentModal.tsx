'use client';

import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { usePayments } from '@/lib/hooks/usePayments';
import { useArtists } from '@/lib/hooks/useArtists';
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_CONFIG } from '@/lib/constants';
import { cn } from '@/lib/utils';
import type { Payment } from '@/types';

const emptyForm = () => ({
  artistId: '',
  amount: '',
  concept: '',
  date: format(new Date(), 'yyyy-MM-dd'),
  method: 'transfer' as Payment['method'],
  status: 'pending' as Payment['status'],
});

function Choice<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-2">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn('flex-1 h-10 text-xs rounded-xl border transition-colors', value === key ? 'bg-accent/15 border-accent text-accent font-semibold' : 'bg-surface border-border text-text-secondary hover:text-text-primary')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Registrar un cobro nuevo o, si se le pasa `payment`, editarlo. */
export function PaymentModal({ isOpen, onClose, payment }: { isOpen: boolean; onClose: () => void; payment?: Payment | null }) {
  const { createPayment, updatePayment } = usePayments();
  const { artists } = useArtists();
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setForm(payment
      ? { artistId: payment.artistId, amount: String(payment.amount), concept: payment.concept || '', date: payment.date.slice(0, 10), method: payment.method, status: payment.status }
      : emptyForm());
  }, [isOpen, payment]);

  const set = (patch: Partial<typeof form>) => setForm(prev => ({ ...prev, ...patch }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const data = { ...form, amount: Number(form.amount) };
    const result = payment ? await updatePayment(payment.id, data) : await createPayment(data);
    setSaving(false);
    if (result.success) onClose();
    else setError(result.error || 'No se pudo guardar el pago');
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={payment ? 'Editar pago' : 'Registrar pago'}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div role="alert" className="p-3 bg-error/10 text-error rounded-xl text-sm">{error}</div>}
        <div className="space-y-2">
          <Label htmlFor="artist">Artista</Label>
          <select
            id="artist"
            required
            value={form.artistId}
            onChange={e => set({ artistId: e.target.value })}
            className="flex h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm text-text-primary focus:ring-2 focus:ring-accent outline-none"
          >
            <option value="">Selecciona un artista</option>
            {artists.filter(a => a.status !== 'archived' || a.id === form.artistId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="concept">Concepto</Label>
          <Input id="concept" required placeholder="Ej. Anticipo mezcla EP" value={form.concept} onChange={e => set({ concept: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="amount">Cantidad (€)</Label>
            <Input id="amount" type="number" inputMode="decimal" step="0.01" required placeholder="0" value={form.amount} onChange={e => set({ amount: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="date">Fecha</Label>
            <DatePicker id="date" required value={form.date} onChange={date => set({ date })} />
          </div>
        </div>
        <div className="space-y-2">
          <Label>Estado</Label>
          <Choice value={form.status} onChange={status => set({ status })} options={Object.entries(PAYMENT_STATUS_CONFIG).map(([k, v]) => [k as Payment['status'], v.label])} />
        </div>
        <div className="space-y-2">
          <Label>Método de pago</Label>
          <Choice value={form.method} onChange={method => set({ method })} options={Object.entries(PAYMENT_METHOD_LABELS) as [Payment['method'], string][]} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button type="submit" disabled={saving || !form.artistId || !form.amount || !form.concept.trim()}>
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{payment ? 'Guardar cambios' : 'Registrar pago'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
