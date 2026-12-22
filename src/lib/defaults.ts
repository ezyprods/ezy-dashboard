import type { ArtistConfig, Project } from '@/types';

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
