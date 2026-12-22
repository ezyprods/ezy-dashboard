import { NextResponse } from 'next/server';
import { findAndReadJsonFile, saveJsonFile } from '@/lib/drive';
import type { PortalConfig } from '@/types';
import { randomBytes } from 'crypto';

import { requireStudio } from '@/lib/routeAuth';
export const dynamic = 'force-dynamic';

const DEFAULT_MODULES = [
  { id: 'bounces', type: 'bounces', isVisible: true, order: 0, title: 'Últimas mezclas y archivos' },
  { id: 'releases', type: 'releases', isVisible: true, order: 1, title: 'Previews y lanzamientos' },
  { id: 'finances', type: 'finances', isVisible: false, order: 2, title: 'Resumen financiero' },
  { id: 'tasks', type: 'tasks', isVisible: true, order: 3, title: 'Estado del trabajo' },
  { id: 'beats', type: 'beats', isVisible: true, order: -1, title: 'Beats para ti' },
];

const defaultPortalConfig = (id: string): PortalConfig => ({
  artistId: id,
  token: randomBytes(16).toString('hex'),
  producerName: 'EZY Studio',
  showFeedback: true,
  welcomeMessage: '',
  hiddenProjectIds: [],
  createdAt: new Date().toISOString(),
  modules: DEFAULT_MODULES as any,
});

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStudio();
  if (denied) return denied;
  try {
    const { id } = await params;
    let config = await findAndReadJsonFile<PortalConfig>('portal_config.json', id);
    
    if (!config) {
      // Se guarda al cambiar algo, no por mirar
      config = defaultPortalConfig(id);
    } else {
      if (!config.modules) {
        config.modules = DEFAULT_MODULES as any;
      } else {
        const existingTypes = new Set(config.modules.map((m: any) => m.type));
        DEFAULT_MODULES.forEach(defMod => {
          if (!existingTypes.has(defMod.type)) {
            config!.modules!.push({ ...defMod, order: defMod.type === 'beats' ? -1 : config!.modules!.length } as any);
          }
        });
      }
    }
    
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
