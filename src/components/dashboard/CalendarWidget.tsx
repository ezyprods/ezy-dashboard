'use client';

import { CalendarOff, Loader2, Plus } from 'lucide-react';
import { format, isToday, isTomorrow, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { Button } from '@/components/ui/Button';
import { useAppData, type CalendarEvent } from '@/lib/contexts/AppDataContext';

function eventDate(event: CalendarEvent): string {
  const date = parseISO(event.start);
  const day = isToday(date) ? 'Hoy' : isTomorrow(date) ? 'Mañana' : format(date, 'EEE d MMM', { locale: es });
  return event.allDay ? day : `${day}, ${format(date, 'HH:mm')}`;
}

/** Próximos eventos de Google Calendar (la tarjeta y su título los pone el panel de inicio). */
export function CalendarWidget() {
  const { calendarEvents: events, calendarLoading, calendarError: error } = useAppData();

  if (calendarLoading && events.length === 0) {
    return <div className="h-full flex items-center justify-center p-4"><Loader2 className="w-5 h-5 animate-spin text-text-secondary" /></div>;
  }
  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 p-4 text-center">
        <p className="text-xs text-text-secondary">No se pudo leer Google Calendar.</p>
        <Button onClick={() => { window.location.href = '/api/auth/google-token'; }} variant="outline" size="sm">Volver a conectar</Button>
      </div>
    );
  }
  if (events.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 p-4 text-center">
        <CalendarOff className="w-6 h-6 text-text-secondary/50" />
        <p className="text-xs text-text-secondary">Nada en los próximos 60 días</p>
        <Button asChild variant="outline" size="sm">
          <a href="https://calendar.google.com/calendar/u/0/r/eventedit" target="_blank" rel="noopener noreferrer"><Plus className="w-3.5 h-3.5 mr-1" /> Añadir evento</a>
        </Button>
      </div>
    );
  }
  return (
    <ul className="p-2">
      {events.map(event => (
        <li key={event.id}>
          <a href={event.htmlLink} target="_blank" rel="noopener noreferrer" className="block px-2.5 py-2 rounded-xl hover:bg-surface-elevated transition-colors group">
            <p className="font-semibold text-[13px] text-text-primary group-hover:text-accent transition-colors truncate" title={event.summary}>{event.summary || 'Evento sin título'}</p>
            <p className="text-[11px] text-text-secondary mt-0.5 first-letter:uppercase">{eventDate(event)}</p>
          </a>
        </li>
      ))}
    </ul>
  );
}
