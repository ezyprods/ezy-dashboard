'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Activity, Globe, Palette, Shield } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/ui/PageHeader';
import { AppearanceTab } from '@/components/settings/AppearanceTab';
import { PortalsAccessTab } from '@/components/settings/PortalsAccessTab';
import { SecurityTab } from '@/components/settings/SecurityTab';
import { SystemTab } from '@/components/settings/SystemTab';

const TABS = [
  { id: 'system', label: 'Sistema', icon: Activity, Panel: SystemTab },
  { id: 'portals', label: 'Portales', icon: Globe, Panel: PortalsAccessTab },
  { id: 'appearance', label: 'Apariencia', icon: Palette, Panel: AppearanceTab },
  { id: 'security', label: 'Seguridad', icon: Shield, Panel: SecurityTab },
] as const;

function Settings() {
  const router = useRouter();
  const requested = useSearchParams().get('tab');
  const active = TABS.find(t => t.id === requested) || TABS[0];
  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <PageHeader title="Configuración" description="Estado del sistema, portales, aspecto y acceso" />
      <div className="flex flex-col lg:flex-row gap-4 min-w-0">
        <nav aria-label="Secciones" className="flex lg:flex-col gap-1 lg:w-52 shrink-0 overflow-x-auto scrollbar-hide">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === active.id ? 'page' : undefined}
              onClick={() => router.replace(`/settings?tab=${id}`, { scroll: false })}
              className={cn('h-11 px-3.5 rounded-xl flex items-center gap-2.5 text-sm font-semibold whitespace-nowrap transition-colors', id === active.id ? 'bg-accent/10 text-accent' : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary')}
            >
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
        </nav>
        <div className="flex-1 min-w-0 rounded-2xl border border-border bg-surface-elevated p-4 md:p-6"><active.Panel /></div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return <Suspense><Settings /></Suspense>;
}
