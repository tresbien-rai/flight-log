/**
 * The few Google Drive calls the app makes, behind an interface so tests use a fake and the
 * rest of the app never sees HTTP. The app uses the `drive.file` scope, so it sees only the
 * files and folders it created itself. See docs/DESIGN.md §3.3.
 */

export const FOLDER_NAME = 'Flight Log';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveFile {
  id: string;
  name: string;
  /** UTC ISO instant of the last change, as Drive reports it. */
  modifiedTime: string;
  size?: number;
}

export interface DriveApi {
  /** The visible "Flight Log" folder, created if the app has not made one. Returns its id. */
  ensureFolder(): Promise<string>;
  /** A folder of that name inside `parentId`, created if there is none. Returns its id. */
  ensureSubfolder(parentId: string, name: string): Promise<string>;
  /** Names of the files the app has put in the folder (not in the trash). */
  listNames(folderId: string): Promise<string[]>;
  /** The files the app has put in the folder (not in the trash). */
  listFiles(folderId: string): Promise<DriveFile[]>;
  /** Moves a file to Drive's trash, where it can be recovered for 30 days. */
  trashFile(fileId: string): Promise<void>;
  /** Copies a file into a folder under a new name, on Drive's side. */
  copyFile(fileId: string, folderId: string, name: string): Promise<DriveFile>;
  /** The file called `name` in the folder, if the app has put one there. */
  findFile(folderId: string, name: string): Promise<DriveFile | undefined>;
  /** Creates the file, or replaces its contents when one with that name exists. */
  putFile(folderId: string, name: string, text: string): Promise<DriveFile>;
  /** The text of a file. */
  readFile(id: string): Promise<string>;
}

/** Drive refused or failed. `status` is the HTTP status; 401 means the sign-in has lapsed. */
export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

/** Escapes a value for a Drive search query. */
const quote = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * Drive over HTTPS. `token` is asked for on every call, so a refreshed sign-in is picked up
 * and a missing one fails with a 401 `DriveError` instead of a vague network error.
 */
export function createDriveApi(
  token: () => string | undefined,
  fetcher: typeof fetch = (...args) => fetch(...args),
): DriveApi {
  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    const bearer = token();
    if (!bearer) throw new DriveError(401, 'Not signed in to Google.');
    let response: Response;
    try {
      response = await fetcher(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${bearer}` },
      });
    } catch (error) {
      throw new DriveError(0, `Google Drive could not be reached: ${String(error)}`);
    }
    if (!response.ok) {
      let detail = '';
      try {
        const body = (await response.json()) as { error?: { message?: string } };
        detail = body.error?.message ?? '';
      } catch {
        // No readable error body.
      }
      throw new DriveError(response.status, detail || `Drive answered ${response.status}.`);
    }
    return response;
  }

  const json = async <T>(response: Response) => (await response.json()) as T;

  async function list(query: string, pageSize = 10): Promise<DriveFile[]> {
    const params = new URLSearchParams({
      q: query,
      fields: 'files(id,name,modifiedTime,size)',
      spaces: 'drive',
      pageSize: String(pageSize),
    });
    const body = await json<{ files?: (Omit<DriveFile, 'size'> & { size?: string })[] }>(
      await call(`${API}/files?${params}`),
    );
    return (body.files ?? []).map((file) => toFile(file));
  }

  const toFile = ({ size, ...rest }: Omit<DriveFile, 'size'> & { size?: string }): DriveFile => ({
    ...rest,
    ...(size === undefined ? {} : { size: Number(size) }),
  });

  async function folder(name: string, parentId?: string): Promise<string> {
    const within = parentId ? ` and ${quote(parentId)} in parents` : '';
    const found = await list(
      `mimeType = '${FOLDER_MIME}' and name = ${quote(name)} and trashed = false${within}`,
    );
    if (found[0]) return found[0].id;
    const created = await json<{ id: string }>(
      await call(`${API}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mimeType: FOLDER_MIME,
          ...(parentId ? { parents: [parentId] } : {}),
        }),
      }),
    );
    return created.id;
  }

  return {
    ensureFolder() {
      return folder(FOLDER_NAME);
    },

    ensureSubfolder(parentId, name) {
      return folder(name, parentId);
    },

    async listNames(folderId) {
      return (await this.listFiles(folderId)).map((f) => f.name);
    },

    listFiles(folderId) {
      return list(`${quote(folderId)} in parents and trashed = false`, 1000);
    },

    async trashFile(fileId) {
      await call(`${API}/files/${encodeURIComponent(fileId)}?fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
    },

    async copyFile(fileId, folderId, name) {
      const file = await json<Omit<DriveFile, 'size'> & { size?: string }>(
        await call(
          `${API}/files/${encodeURIComponent(fileId)}/copy?fields=id,name,modifiedTime,size`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, parents: [folderId] }),
          },
        ),
      );
      return toFile(file);
    },

    async findFile(folderId, name) {
      const found = await list(
        `${quote(folderId)} in parents and name = ${quote(name)} and trashed = false`,
      );
      return found[0];
    },

    async putFile(folderId, name, text) {
      const existing = await this.findFile(folderId, name);
      const metadata = existing
        ? { name }
        : { name, parents: [folderId], mimeType: 'application/json' };
      const boundary = `flight-log-${Math.random().toString(36).slice(2)}`;
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${text}\r\n--${boundary}--`;
      const url = existing ? `${UPLOAD}/files/${existing.id}` : `${UPLOAD}/files`;
      const file = await json<Omit<DriveFile, 'size'> & { size?: string }>(
        await call(`${url}?uploadType=multipart&fields=id,name,modifiedTime,size`, {
          method: existing ? 'PATCH' : 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body,
        }),
      );
      return toFile(file);
    },

    async readFile(id) {
      return (await call(`${API}/files/${encodeURIComponent(id)}?alt=media`)).text();
    },
  };
}

/** A Drive held in memory, for tests. Files are keyed by folder and name. */
export function createMemoryDrive(now: () => string = () => new Date().toISOString()): DriveApi & {
  files: Map<string, { file: DriveFile; text: string }>;
} {
  const files = new Map<string, { file: DriveFile; text: string }>();
  const folders = new Map<string, string>();
  let next = 1;
  const folder = (key: string) => {
    let id = folders.get(key);
    if (!id) {
      id = `folder-${next++}`;
      folders.set(key, id);
    }
    return id;
  };
  const byId = (id: string) => [...files.values()].find((held) => held.file.id === id);
  const drive: DriveApi & { files: typeof files } = {
    files,
    async ensureFolder() {
      return folder(FOLDER_NAME);
    },
    async ensureSubfolder(parentId, name) {
      return folder(`${parentId}/${name}`);
    },
    async listNames(folderId) {
      return (await drive.listFiles(folderId)).map((f) => f.name);
    },
    async listFiles(folderId) {
      return [...files.entries()]
        .filter(([key]) => key.startsWith(`${folderId}/`))
        .map(([, held]) => held.file);
    },
    async trashFile(fileId) {
      for (const [key, held] of files) if (held.file.id === fileId) files.delete(key);
    },
    async copyFile(fileId, folderId, name) {
      const held = byId(fileId);
      if (!held) throw new DriveError(404, 'File not found.');
      return drive.putFile(folderId, name, held.text);
    },
    async findFile(folderId, name) {
      return files.get(`${folderId}/${name}`)?.file;
    },
    async putFile(folderId, name, text) {
      const key = `${folderId}/${name}`;
      const file: DriveFile = {
        id: files.get(key)?.file.id ?? `file-${next++}`,
        name,
        modifiedTime: now(),
        size: text.length,
      };
      files.set(key, { file, text });
      return file;
    },
    async readFile(id) {
      const held = byId(id);
      if (!held) throw new DriveError(404, 'File not found.');
      return held.text;
    },
  };
  return drive;
}
