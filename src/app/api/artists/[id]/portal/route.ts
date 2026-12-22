import { NextResponse } from 'next/server';
import { findAndReadJsonFile, saveJsonFile } from '@/lib/drive';
import type { PortalConfig } from '@/types';
import { completePortalModules, defaultPortalConfig } from '@/lib/defaults';

import { requireStudio } from '@/lib/routeAuth';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const { id } = await params;
    // Se guarda al cambiar algo, no por mirar
    const config = completePortalModules(await findAndReadJsonFile<PortalConfig>('portal_config.json', id) || defaultPortalConfig(id));

    return NextResponse.json({ config });
  } catch (error: any) {
    console.error('API /portal GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch portal config' }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await request.json();
    
    const config = (await findAndReadJsonFile<PortalConfig>('portal_config.json', id)) || defaultPortalConfig(id);
    
    // The artist id and portal token can never be changed from the client
    const { token: _token, artistId: _artistId, createdAt: _createdAt, ...safeBody } = body || {};
    const updatedConfig = { ...config, ...safeBody, artistId: config.artistId || id, token: config.token };
    await saveJsonFile('portal_config.json', updatedConfig, id);
    
    return NextResponse.json({ config: updatedConfig });
  } catch (error: any) {
    return NextResponse.json({ error: 'Failed to update portal config' }, { status: 500 });
  }
}
