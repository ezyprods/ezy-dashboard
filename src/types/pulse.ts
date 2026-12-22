export interface DashboardAlert {
  id: string;
  level: 'danger' | 'warning' | 'info';
  text: string;
  href: string;
}

export interface SystemStatus {
  vercel: { used: number; limit: number; soft: number; hard: number; level: 'ok' | 'soft' | 'hard'; reopensOn: string | null };
  /** Última comprobación diaria del descargador; null si aún no hay ninguna */
  downloader: { ok: boolean; checkedAt: string | null; error: string | null } | null;
}
