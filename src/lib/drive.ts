import { auth as driveAuth, drive as driveApi } from '@googleapis/drive';
import { DRIVE_ROOT_FOLDER_ID, isSystemFile } from './constants';
import { getFileType } from './utils';
import type { DriveFile, FileType } from '@/types';

/**
 * Escapes a value placed inside a quoted Drive query literal. Ids and names reach these queries
 * from URLs (e.g. the public portal), so an unescaped quote could rewrite the query.
 */
export const escapeDriveQuery = (value: string) => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

// Un solo cliente por función: guarda el pase de Google y lo renueva cuando caduca. Con uno nuevo en cada
// llamada, una pantalla pedía más de cien pases y Google los frenaba (hasta 23 s de espera).
let authClient: InstanceType<typeof driveAuth.OAuth2> | null = null;

// Cliente de Google Auth para Drive
export const getDriveAuthClient = () => {
  if (authClient) return authClient;
  const oauth2Client = new driveAuth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.BETTER_AUTH_URL + '/api/auth/callback/google'
  );

  const token = process.env.GOOGLE_DRIVE_REFRESH_TOKEN || process.env.GOOGLE_REFRESH_TOKEN;
  if (token) {
    oauth2Client.setCredentials({ refresh_token: token });
  }

  authClient = oauth2Client;
  return oauth2Client;
};

// El cliente de Calendar vive ahora en `lib/calendarAuth.ts`, para que las
// rutas de calendario no arrastren el cliente de Drive a su bundle.

export const getDriveService = () => {
  return driveApi({ version: 'v3', auth: getDriveAuthClient() });
};

/**
 * Crea una nueva carpeta en Drive
 */
export async function createFolder(name: string, parentId: string = DRIVE_ROOT_FOLDER_ID): Promise<string> {
  const drive = getDriveService();
  
  const fileMetadata = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
    parents: [parentId],
  };

  const response = await drive.files.create({
    requestBody: fileMetadata,
    fields: 'id',
    supportsAllDrives: true,
  });

  if (!response.data.id) {
    throw new Error(`Failed to create folder: ${name}`);
  }

  // Activa acceso público de lectura por defecto para que quien tenga el enlace pueda acceder directamente
  try {
    await drive.permissions.create({
      fileId: response.data.id,
      requestBody: { role: 'reader', type: 'anyone' },
      supportsAllDrives: true,
    });
  } catch (permErr: any) {
    console.warn(`[createFolder] Notice: Could not set default anyone reader permission for folder ${response.data.id}:`, permErr?.message);
  }

  return response.data.id;
}

/**
 * Crea o actualiza un archivo JSON con metadatos
 */
export async function saveJsonFile(name: string, data: any, parentId: string): Promise<string> {
  const drive = getDriveService();
  
  // Primero comprobamos si ya existe
  const query = `name='${escapeDriveQuery(name)}' and '${escapeDriveQuery(parentId)}' in parents and trashed=false`;
  const existing = await drive.files.list({ 
    q: query, 
    fields: 'files(id)',
    // Si hay copias repetidas en la carpeta, siempre se usa la más reciente
    orderBy: 'modifiedTime desc',
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
  });
  
  const fileMetadata = {
    name,
    mimeType: 'application/json',
    parents: existing.data.files && existing.data.files.length === 0 ? [parentId] : undefined,
  };

  const media = {
    mimeType: 'application/json',
    body: JSON.stringify(data, null, 2),
  };

  if (existing.data.files && existing.data.files.length > 0) {
    // Actualizar existente
    const fileId = existing.data.files[0].id!;
    await drive.files.update({
      fileId,
      media: media,
      supportsAllDrives: true,
    });
    return fileId;
  } else {
    // Crear nuevo
    const response = await drive.files.create({
      requestBody: fileMetadata,
      media: media,
      fields: 'id',
      supportsAllDrives: true,
    });
    return response.data.id!;
  }
}

/**
 * Lee un archivo JSON de Drive
 */
export async function readJsonFile<T>(fileId: string): Promise<T> {
  const drive = getDriveService();
  
  const response = await drive.files.get({
    fileId,
    alt: 'media',
    supportsAllDrives: true,
  });

  return response.data as T;
}

/**
 * Busca un archivo JSON por nombre en una carpeta y lo lee
 */
export async function findAndReadJsonFile<T>(name: string, folderId: string): Promise<T | null> {
  const drive = getDriveService();
  const query = `name='${escapeDriveQuery(name)}' and '${escapeDriveQuery(folderId)}' in parents and trashed=false`;
  
  const existing = await drive.files.list({ 
    q: query, 
    fields: 'files(id)',
    // Si hay copias repetidas en la carpeta, siempre se usa la más reciente
    orderBy: 'modifiedTime desc',
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
  });
  
  if (!existing.data.files || existing.data.files.length === 0) {
    return null;
  }
  
  return readJsonFile<T>(existing.data.files[0].id!);
}

/**
 * Lista subcarpetas directas (Ej: para listar todos los artistas)
 */
export async function listFolders(parentId: string = DRIVE_ROOT_FOLDER_ID) {
  const drive = getDriveService();
  const query = `mimeType='application/vnd.google-apps.folder' and '${escapeDriveQuery(parentId)}' in parents and trashed=false`;
  
  let allFiles: any[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const response: any = await drive.files.list({
      q: query,
      fields: 'nextPageToken, files(id, name, createdTime, webViewLink)',
      orderBy: 'name',
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      pageSize: 1000,
      pageToken: pageToken,
    });
    
    if (response.data.files) {
      allFiles = allFiles.concat(response.data.files);
    }
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);

  return allFiles;
}

/**
 * Función recursiva para obtener todas las carpetas y sus archivos
 */
export async function fetchFoldersRecursively(drive: any, parentId: string, parentPath: string = ''): Promise<{folders: any[], files: any[]}> {
  let allFolders: any[] = [];
  let rootFiles: any[] = [];
  let items: any[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const response: any = await drive.files.list({
      q: `'${escapeDriveQuery(parentId)}' in parents and trashed=false`,
      fields: 'nextPageToken, files(id, name, mimeType, webViewLink, webContentLink, createdTime, modifiedTime, size, appProperties)',
      orderBy: 'folder, name',
      pageSize: 1000,
      pageToken: pageToken,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
    });
    
    if (response.data.files) {
      items = items.concat(response.data.files);
    }
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);
  
  // Archivos directos en este parent (ocultamos los de sistema)
  const files = items.filter((f: any) => 
    f.mimeType !== 'application/vnd.google-apps.folder' && 
    !isSystemFile(f.name, f.mimeType)
  ).map((f: any) => {
    const expiresAt = f.appProperties?.expiresAt ? parseInt(f.appProperties.expiresAt, 10) : null;
    return {
      ...f,
      bpm: f.appProperties?.bpm || null,
      key: f.appProperties?.key || null,
      expiresAt,
    };
  }).filter((f: any) => {
    // Caducado: se oculta ya; la limpieza diaria lo lleva a la papelera
    return !(f.expiresAt && f.expiresAt < Date.now());
  });
  rootFiles = files;

  // Carpetas directas
  const folders = items.filter((f: any) => f.mimeType === 'application/vnd.google-apps.folder');

  const folderPromises = folders.map(async (folder: any) => {
    const currentPath = parentPath ? `${parentPath} / ${folder.name}` : folder.name;
    const { folders: subFolders, files: subFiles } = await fetchFoldersRecursively(drive, folder.id, currentPath);
    return {
      folderId: folder.id,
      name: currentPath,
      files: subFiles,
      subFolders,
    };
  });

  const results = await Promise.all(folderPromises);

  for (const res of results) {
    allFolders.push({
      id: res.folderId,
      name: res.name,
      files: res.files,
    });
    allFolders = allFolders.concat(res.subFolders);
  }

  return { folders: allFolders, files: rootFiles };
}

/**
 * Lista todos los archivos (no carpetas) de una carpeta
 */
export async function listFiles(parentId: string): Promise<DriveFile[]> {
  const drive = getDriveService();
  const query = `mimeType!='application/vnd.google-apps.folder' and '${escapeDriveQuery(parentId)}' in parents and trashed=false`;
  
  let allFiles: any[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const response: any = await drive.files.list({
      q: query,
      fields: 'nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime, webViewLink, webContentLink, thumbnailLink, appProperties)',
      orderBy: 'modifiedTime desc',
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      pageSize: 1000,
      pageToken: pageToken,
    });
    
    if (response.data.files) {
      allFiles = allFiles.concat(response.data.files);
    }
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken);

  const files = allFiles;
  
  return files.map(file => ({
    id: file.id!,
    name: file.name!,
    mimeType: file.mimeType!,
    size: parseInt(file.size || '0', 10),
    createdTime: file.createdTime!,
    modifiedTime: file.modifiedTime!,
    webViewLink: file.webViewLink || undefined,
    webContentLink: file.webContentLink || undefined,
    thumbnailLink: file.thumbnailLink || undefined,
    downloadable: true,
    playable: true,
    parentFolderId: parentId,
    fileType: getFileType(file.mimeType!),
    expiresAt: file.appProperties?.expiresAt ? parseInt(file.appProperties.expiresAt, 10) : undefined,
    bpm: file.appProperties?.bpm || undefined,
    key: file.appProperties?.key || undefined,
  }));
}

/**
 * Establece la fecha de expiración de un archivo (para borrado automático)
 */
export async function setFileExpiration(fileId: string, expirationTimestamp: number | null): Promise<void> {
  const drive = getDriveService();
  await drive.files.update({
    fileId,
    requestBody: {
      appProperties: {
        isTemporary: expirationTimestamp ? 'true' : null,
        expiresAt: expirationTimestamp ? expirationTimestamp.toString() : null,
      } as any
    },
    supportsAllDrives: true,
  });
}

/**
 * Mueve a la papelera de Drive los archivos cuya fecha de expiración ha pasado. Se pueden
 * recuperar durante 30 días; después los borra Google.
 * Retorna los archivos eliminados y el total limpiado.
 */
export async function cleanupExpiredFiles(): Promise<{ deletedCount: number; deletedFiles: { id: string; name: string; expiredAt: number }[] }> {
  try {
    const drive = getDriveService();
    const now = Date.now();
    const deletedFiles: { id: string; name: string; expiredAt: number }[] = [];

    // 1. Consulta rápida: archivos explícitamente etiquetados como isTemporary
    let pageToken: string | undefined = undefined;
    const itemsToCheck: any[] = [];

    do {
      const res: any = await drive.files.list({
        q: "appProperties has { key='isTemporary' and value='true' } and trashed=false",
        fields: 'nextPageToken, files(id, name, appProperties)',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        pageSize: 1000,
        pageToken,
      });

      if (res.data.files) {
        itemsToCheck.push(...res.data.files);
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);

    // 2. Procesar y eliminar los que hayan caducado
    for (const file of itemsToCheck) {
      if (!file.id) continue;
      const expiresAt = file.appProperties?.expiresAt ? parseInt(file.appProperties.expiresAt, 10) : null;
      if (expiresAt && expiresAt <= now) {
        try {
          await trashFile(file.id);
          deletedFiles.push({
            id: file.id,
            name: file.name || 'Sin nombre',
            expiredAt: expiresAt,
          });
        } catch (delErr) {
          console.error(`[cleanupExpiredFiles] Error deleting file ${file.id} (${file.name}):`, delErr);
        }
      }
    }

    return {
      deletedCount: deletedFiles.length,
      deletedFiles,
    };
  } catch (error: any) {
    console.error('[cleanupExpiredFiles] Global scan error:', error);
    return { deletedCount: 0, deletedFiles: [] };
  }
}

/** Mueve un archivo o carpeta a la papelera de Drive (recuperable durante 30 días). */
export async function trashFile(fileId: string): Promise<void> {
  await getDriveService().files.update({
    fileId,
    requestBody: { trashed: true },
    supportsAllDrives: true,
  });
}

/**
 * Lista los permisos de un archivo o carpeta
 */
export async function listPermissions(fileId: string) {
  const drive = getDriveService();
  const response = await drive.permissions.list({
    fileId,
    fields: 'permissions(id, type, role, emailAddress, displayName, photoLink, deleted)',
    supportsAllDrives: true,
  });
  return response.data.permissions || [];
}

/**
 * Crea un permiso (Compartir con alguien o hacer público)
 */
export async function shareFile(fileId: string, role: string, type: string, emailAddress?: string): Promise<any> {
  const drive = getDriveService();
  const requestBody: any = { role, type };
  if (emailAddress && type === 'user') {
    requestBody.emailAddress = emailAddress;
  }
  
  try {
    const response = await drive.permissions.create({
      fileId,
      requestBody,
      sendNotificationEmail: !!emailAddress, // Enviar email si es a un usuario
      supportsAllDrives: true,
    });
    return response.data;
  } catch (err: any) {
    // Si ya existe un permiso para 'anyone', actualizarlo en lugar de fallar
    if (type === 'anyone') {
      try {
        const list = await drive.permissions.list({
          fileId,
          fields: 'permissions(id, type, role)',
          supportsAllDrives: true,
        });
        const existing = list.data.permissions?.find(p => p.type === 'anyone');
        if (existing && existing.id) {
          const updateRes = await drive.permissions.update({
            fileId,
            permissionId: existing.id,
            requestBody: { role },
            supportsAllDrives: true,
          });
          return updateRes.data;
        }
      } catch (updateErr: any) {
        console.warn(`[shareFile] Failed to update existing anyone permission:`, updateErr?.message);
      }
    }
    throw err;
  }
}

/**
 * Revoca un permiso
 */
export async function revokePermission(fileId: string, permissionId: string): Promise<void> {
  const drive = getDriveService();
  await drive.permissions.delete({
    fileId,
    permissionId,
    supportsAllDrives: true,
  });
}

/**
 * Asegura que uno o más archivos/carpetas tengan acceso público directo como lectores (role: 'reader', type: 'anyone')
 * sin requerir inicio de sesión ni solicitud de permisos.
 */
export async function makeFilesPublic(
  fileIds: string[],
  role: 'writer' | 'reader' = 'reader'
): Promise<{ success: boolean; updated: string[]; errors: any[] }> {
  const drive = getDriveService();
  const updated: string[] = [];
  const errors: any[] = [];

  const uniqueIds = Array.from(new Set(fileIds.filter(Boolean)));

  await Promise.all(
    uniqueIds.map(async (fileId) => {
      try {
        const list = await drive.permissions.list({
          fileId,
          fields: 'permissions(id, type, role)',
          supportsAllDrives: true,
        });
        const perms = list.data.permissions || [];
        const existingAnyone = perms.find((p) => p.type === 'anyone');

        if (existingAnyone) {
          if (existingAnyone.role !== role) {
            await drive.permissions.update({
              fileId,
              permissionId: existingAnyone.id!,
              requestBody: { role },
              supportsAllDrives: true,
            });
          }
        } else {
          await drive.permissions.create({
            fileId,
            requestBody: { role, type: 'anyone' },
            supportsAllDrives: true,
          });
        }
        updated.push(fileId);
      } catch (err: any) {
        console.warn(`[drive.makeFilesPublic] Error setting permissions on ${fileId}:`, err?.message || err);
        errors.push({ fileId, error: err?.message || 'Unknown error' });
      }
    })
  );

  return { success: errors.length === 0, updated, errors };
}
