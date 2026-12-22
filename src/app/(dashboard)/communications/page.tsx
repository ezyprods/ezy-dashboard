'use client';

import { useMemo, useState } from 'react';
import { Copy, ExternalLink, Loader2, Mail, MessageCircle, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { ArtistAvatar } from '@/components/ui/ArtistAvatar';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { copyText } from '@/components/explorer/explorerUtils';
import { useArtists } from '@/lib/hooks/useArtists';
import { useProjects } from '@/lib/hooks/useProjects';
import { cn, formatPhoneNumber, getWhatsAppUrl, sortArtistsByRecent } from '@/lib/utils';

const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

interface Context { name: string; project: string; portal: string }
const TEMPLATES: { id: string; label: string; subject: (c: Context) => string; text: (c: Context) => string }[] = [
  {
    id: 'version', label: 'Nueva versión',
    subject: c => (c.project ? `Nueva versión de ${c.project}` : 'Nueva versión en tu portal'),
    text: c => `Hola ${c.name}, he subido una nueva versión${c.project ? ` de «${c.project}»` : ''}. Escúchala cuando puedas y me dices qué te parece:\n${c.portal}`,
  },
  {
    id: 'final', label: 'Archivos listos',
    subject: c => (c.project ? `${c.project}: archivos listos` : 'Tus archivos están listos'),
    text: c => `Hola ${c.name}, ya tienes listos los archivos${c.project ? ` de «${c.project}»` : ''}. Puedes descargarlos desde tu portal:\n${c.portal}`,
  },
  {
    id: 'portal', label: 'Enlace al portal',
    subject: () => 'Tu portal en EZY',
    text: c => `Hola ${c.name}, este es tu portal: ahí tienes siempre tus mezclas y archivos actualizados.\n${c.portal}`,
  },
];

const FIELD = 'w-full h-10 px-3 rounded-xl bg-surface border border-border text-sm text-text-primary focus:outline-none focus:border-accent';

export default function CommunicationsPage() {
  const { activeArtists, isLoading, updateArtist } = useArtists();
  const [artistId, setArtistId] = useState('');
  const [query, setQuery] = useState('');
  const { projects, isLoading: loadingProjects } = useProjects(artistId);
  const [projectId, setProjectId] = useState('');
  const [templateId, setTemplateId] = useState(TEMPLATES[0].id);
  const [edited, setEdited] = useState<string | null>(null);
  const [contact, setContact] = useState<{ email: string; phone: string } | null>(null);
  const [savingContact, setSavingContact] = useState(false);

  const artist = activeArtists.find(a => a.id === artistId);
  const template = TEMPLATES.find(t => t.id === templateId) || TEMPLATES[0];
  const context: Context = {
    name: artist?.name || '',
    project: projects.find(p => p.id === projectId)?.title || '',
    portal: artist && typeof window !== 'undefined' ? `${window.location.origin}/portal/${artist.id}` : '',
  };
  const message = edited ?? template.text(context);

  const list = useMemo(() => {
    const q = normalize(query.trim());
    return sortArtistsByRecent(activeArtists).filter(a => !q || normalize(a.name || '').includes(q));
  }, [activeArtists, query]);

  const choose = (id: string) => { setArtistId(id); setProjectId(''); setEdited(null); setContact(null); };

  const saveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!artist || !contact) return;
    setSavingContact(true);
    const result = await updateArtist(artist.id, { email: contact.email.trim(), phone: contact.phone.trim() ? formatPhoneNumber(contact.phone) : '' });
    setSavingContact(false);
    if (result.success) { setContact(null); toast.success('Contacto guardado'); }
    else toast.error(result.error || 'No se pudo guardar el contacto');
  };

  const mailUrl = artist?.email
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(artist.email)}&su=${encodeURIComponent(template.subject(context))}&body=${encodeURIComponent(message)}`
    : '';

  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <PageHeader title="Comunicaciones" description="Prepara el aviso y envíalo por WhatsApp o Gmail, con el enlace a su portal" />

      <div className="grid grid-cols-1 lg:grid-cols-[18rem_1fr] gap-4">
        <section aria-label="Artistas" className={cn('rounded-2xl border border-border bg-surface-elevated overflow-hidden flex-col lg:h-[calc(100dvh-14rem)] lg:min-h-[420px]', artist ? 'hidden lg:flex' : 'flex')}>
          <div className="relative p-2 border-b border-border/60">
            <Search className="w-4 h-4 text-text-secondary absolute left-5 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar artista…" className={cn(FIELD, 'pl-9!')} />
          </div>
          <ul className="overflow-y-auto custom-scrollbar p-1.5 max-h-[60vh] lg:max-h-none">
            {isLoading && list.length === 0 && <li className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-accent" /></li>}
            {!isLoading && list.length === 0 && <li className="py-8 text-center text-sm text-text-secondary">Sin resultados</li>}
            {list.map(a => (
              <li key={a.id}>
                <button type="button" onClick={() => choose(a.id)} aria-pressed={a.id === artistId} className={cn('w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left transition-colors', a.id === artistId ? 'bg-accent/10' : 'hover:bg-surface')}>
                  <ArtistAvatar name={a.name} photoUrl={a.photoUrl} size="sm" />
                  <span className="min-w-0 flex-1 text-sm font-medium text-text-primary truncate">{a.name}</span>
                  {a.phone && <MessageCircle className="w-3.5 h-3.5 text-success shrink-0" aria-label="Tiene teléfono" />}
                  {a.email && <Mail className="w-3.5 h-3.5 text-text-secondary shrink-0" aria-label="Tiene email" />}
                </button>
              </li>
            ))}
          </ul>
        </section>

        {!artist ? (
          <section className="hidden lg:flex rounded-2xl border border-dashed border-border items-center justify-center text-sm text-text-secondary">Elige un artista para preparar el mensaje</section>
        ) : (
          <section className="rounded-2xl border border-border bg-surface-elevated p-4 md:p-5 space-y-5">
            <div className="flex items-center gap-3">
              <ArtistAvatar name={artist.name} photoUrl={artist.photoUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="font-bold text-text-primary truncate">{artist.name}</p>
                <p className="text-xs text-text-secondary truncate">{[artist.phone, artist.email].filter(Boolean).join(' · ') || 'Sin teléfono ni email'}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setContact(contact ? null : { email: artist.email || '', phone: artist.phone || '' })}>{contact ? 'Cancelar' : 'Editar contacto'}</Button>
              <button type="button" onClick={() => choose('')} className="lg:hidden w-9 h-9 inline-flex items-center justify-center rounded-lg text-text-secondary" aria-label="Elegir otro artista"><X className="w-4 h-4" /></button>
            </div>

            {contact && (
              <form onSubmit={saveContact} className="grid sm:grid-cols-[1fr_1fr_auto] gap-2">
                <input type="tel" value={contact.phone} onChange={e => setContact({ ...contact, phone: e.target.value })} placeholder="Teléfono" aria-label="Teléfono" className={FIELD} />
                <input type="email" value={contact.email} onChange={e => setContact({ ...contact, email: e.target.value })} placeholder="Email" aria-label="Email" className={FIELD} />
                <Button type="submit" disabled={savingContact}>{savingContact ? 'Guardando…' : 'Guardar'}</Button>
              </form>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-semibold text-text-secondary mb-1.5">Tipo de aviso</p>
                <div className="flex flex-wrap gap-1.5">
                  {TEMPLATES.map(t => (
                    <button key={t.id} type="button" aria-pressed={t.id === templateId} onClick={() => { setTemplateId(t.id); setEdited(null); }} className={cn('h-9 px-3 rounded-lg text-xs font-semibold border transition-colors', t.id === templateId ? 'bg-accent/15 border-accent text-accent' : 'bg-surface border-border text-text-secondary hover:text-text-primary')}>{t.label}</button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="block text-xs font-semibold text-text-secondary mb-1.5">Proyecto (opcional)</span>
                <select value={projectId} onChange={e => { setProjectId(e.target.value); setEdited(null); }} disabled={loadingProjects} className={FIELD}>
                  <option value="">{loadingProjects ? 'Cargando…' : 'Ninguno en concreto'}</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </label>
            </div>

            <label className="block">
              <span className="block text-xs font-semibold text-text-secondary mb-1.5">Mensaje</span>
              <textarea value={message} onChange={e => setEdited(e.target.value)} rows={6} className="w-full p-3 rounded-xl bg-surface border border-border text-sm text-text-primary leading-relaxed resize-y focus:outline-none focus:border-accent" />
            </label>

            <div className="flex flex-wrap gap-2">
              <Button disabled={!artist.phone} onClick={() => window.open(getWhatsAppUrl(artist.phone!, message), '_blank', 'noopener')} className="gap-2"><MessageCircle className="w-4 h-4" /> Abrir en WhatsApp</Button>
              <Button variant="outline" disabled={!mailUrl} onClick={() => window.open(mailUrl, '_blank', 'noopener')} className="gap-2"><Mail className="w-4 h-4" /> Abrir en Gmail</Button>
              <Button variant="outline" onClick={() => copyText(message, 'Mensaje copiado')} className="gap-2"><Copy className="w-4 h-4" /> Copiar</Button>
              <Button variant="ghost" onClick={() => window.open(context.portal, '_blank', 'noopener')} className="gap-2"><ExternalLink className="w-4 h-4" /> Ver su portal</Button>
            </div>
            {(!artist.phone || !artist.email) && <p className="text-xs text-text-secondary">{!artist.phone && !artist.email ? 'Añade su teléfono o email para abrir el mensaje ya preparado.' : !artist.phone ? 'Falta su teléfono para WhatsApp.' : 'Falta su email para Gmail.'}</p>}
          </section>
        )}
      </div>
    </div>
  );
}
