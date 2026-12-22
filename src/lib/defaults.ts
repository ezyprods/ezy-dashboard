import { randomBytes } from 'node:crypto';
import type { ArtistConfig, PortalConfig, PortalModule, Project } from '@/types';

/**
 * Ficha por defecto de una carpeta creada directamente en Drive. Se calcula al leer y solo se
 * guarda cuando alguien edita algo: abrir una pantalla nunca escribe en Drive.
 */
export function defaultArtistConfig(id: string, name: string | null | undefined, createdTime?: string | null): ArtistConfig {
  const created = createdTime || new Date().toISOString();
  return { id, name: name || 'Artista', genre: [], tags: [], services: [], status: 'active', createdAt: created, updatedAt: created };
}

export function defaultProjectConfig(id: string, artistId: string, name: string | null | undefined, createdTime?: string | null): Project {
  const created = createdTime || new Date().toISOString();
  return { id, artistId, title: name || 'Proyecto sin título', type: 'single', status: 'active', songs: [], createdAt: created, updatedAt: created, driveFolderId: id };
}

const PORTAL_MODULES: PortalModule[] = [
  { id: 'bounces', type: 'bounces', isVisible: true, order: 0, title: 'Últimas mezclas y archivos' },
  { id: 'releases', type: 'releases', isVisible: true, order: 1, title: 'Previews y lanzamientos' },
  { id: 'finances', type: 'finances', isVisible: false, order: 2, title: 'Resumen financiero' },
  { id: 'tasks', type: 'tasks', isVisible: true, order: 3, title: 'Estado del trabajo' },
  { id: 'beats', type: 'beats', isVisible: true, order: -1, title: 'Beats para ti' },
];

export const defaultPortalConfig = (artistId: string): PortalConfig => ({
  artistId,
  token: randomBytes(16).toString('hex'),
  producerName: 'EZY Studio',
  showFeedback: true,
  welcomeMessage: '',
  hiddenProjectIds: [],
  createdAt: new Date().toISOString(),
  modules: structuredClone(PORTAL_MODULES),
});

/** Añade a un portal guardado los apartados que aún no existían cuando se creó. */
export function completePortalModules(config: PortalConfig): PortalConfig {
  if (!config.modules) return { ...config, modules: structuredClone(PORTAL_MODULES) };
  const modules = [...config.modules];
  for (const m of PORTAL_MODULES) {
    if (!modules.some(x => x.type === m.type)) modules.push({ ...m, order: m.type === 'beats' ? -1 : modules.length });
  }
  return { ...config, modules };
}
