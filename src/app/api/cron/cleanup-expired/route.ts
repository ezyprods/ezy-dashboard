export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { NextResponse } from 'next/server';
import { backupIfDue } from '@/lib/backup';
import { cleanupExpiredFiles } from '@/lib/drive';
import { isCronAuthorized } from '@/lib/instagram/secrets';

export async function GET(request: Request) {
  // Vercel Cron sends Authorization: Bearer CRON_SECRET. Without CRON_SECRET the route stays closed.
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'not_configured' }, { status: 503 });
  }
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    // Primero la copia semanal de los datos; si falla, la limpieza sigue igual
    const backup = await backupIfDue().catch(err => {
      console.error('[cron] copia de datos:', err);
      return { error: (err as Error).message };
    });
    const result = await cleanupExpiredFiles();
    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      ...result,
      backup,
    });
  } catch (error: any) {
    console.error('API /api/cron/cleanup-expired error:', error);
    return NextResponse.json(
      { error: 'Failed to run cleanup cron', details: error.message },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  return GET(request);
}
