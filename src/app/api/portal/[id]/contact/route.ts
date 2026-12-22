import { NextResponse } from 'next/server';
import { findAndReadJsonFile, getDriveService, saveJsonFile } from '@/lib/drive';
import { defaultArtistConfig } from '@/lib/defaults';
import { DRIVE_ROOT_FOLDER_ID } from '@/lib/constants';
import { isArtistFolder, portalNotFound } from '@/lib/driveScope';
import { requireStudioOrPortalSession } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * PUT: the artist fills in their own email / phone from the portal (gear icon in the header).
 * They land in artist_config.json, the same fields the upload notifications read.
 * An empty value clears the field.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!(await isArtistFolder(id))) return portalNotFound();
    // Only a browser that opened this artist's portal (or the studio) may change its contact details
    const denied = await requireStudioOrPortalSession(id);
    if (denied) return denied;
    const body = await request.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : '';
    const phone = typeof body.phone === 'string' ? body.phone.replace(/[^\d+\s()-]/g, '').trim().slice(0, 30) : '';

    if (email && !EMAIL_RE.test(email)) {
      return NextResponse.json({ error: 'El email no parece válido' }, { status: 400 });
    }
    if (phone && phone.replace(/\D/g, '').length < 8) {
      return NextResponse.json({ error: 'El teléfono no parece válido' }, { status: 400 });
    }

    let config = await findAndReadJsonFile<any>('artist_config.json', id);
    if (!config) {
      const folder = await getDriveService().files.get({ fileId: id, fields: 'name, createdTime', supportsAllDrives: true });
      config = defaultArtistConfig(id, folder.data.name, folder.data.createdTime);
    }

    const withContact = (entry: any) => {
      const next = { ...entry, updatedAt: new Date().toISOString() };
      if (email) next.email = email; else delete next.email;
      if (phone) next.phone = phone; else delete next.phone;
      return next;
    };
    const updated = withContact(config);
    await saveJsonFile('artist_config.json', updated, id);

    // The dashboard (and the upload notifications) read the artist list from the global db
    const artistsDb = (await findAndReadJsonFile<any[]>('ezy_artists_db.json', DRIVE_ROOT_FOLDER_ID)) || [];
    const index = artistsDb.findIndex(a => a?.id === id);
    if (index !== -1) artistsDb[index] = withContact(artistsDb[index]);
    else artistsDb.push(updated);
    await saveJsonFile('ezy_artists_db.json', artistsDb, DRIVE_ROOT_FOLDER_ID);

    return NextResponse.json({ success: true, contact: { email: updated.email || '', phone: updated.phone || '' } });
  } catch (error: any) {
    console.error('API /portal/[id]/contact PUT error:', error);
    return NextResponse.json({ error: 'No se pudo guardar', details: error.message }, { status: 500 });
  }
}
