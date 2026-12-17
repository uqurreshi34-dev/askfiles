import { useState, useEffect, useCallback } from 'react';
import * as FileSystem from 'expo-file-system';
import RNFS from 'react-native-fs';
import { scanFile } from '@/modules/share-module';
import { recordActivity, readableFolder } from '@/modules/activityLog';
import { moveFileStream } from 'file-reader';

/**
 * A path where nothing exists yet: the path itself, or 'name (1).ext' beside
 * it. Restoring must never replace a file that has since taken the old name.
 */
async function freePath(path: string): Promise<string> {
  if (!(await RNFS.exists(path))) return path;
  const slash = path.lastIndexOf('/');
  const dir = path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 1; n < 1000; n++) {
    const candidate = `${dir}${base} (${n})${ext}`;
    if (!(await RNFS.exists(candidate))) return candidate;
  }
  throw new Error('NO_FREE_NAME');
}

const TRASH_DIR = FileSystem.Paths.document.uri.endsWith('/')
  ? FileSystem.Paths.document.uri + 'trash/'
  : FileSystem.Paths.document.uri + '/trash/';

const TRASH_META = TRASH_DIR + '.meta.json';
const TRASH_EXPIRY_DAYS = 30;

export interface TrashFile {
  name: string;
  uri: string;
  size: number;
  deletedAt: number;
  originalUri: string;
}

async function ensureTrashDir() {
  try {
    const dir = new FileSystem.Directory(TRASH_DIR);
    if (!dir.exists) dir.create();
  } catch {}
}

async function readMeta(): Promise<Record<string, { originalUri: string; deletedAt: number }>> {
  try {
    const file = new FileSystem.File(TRASH_META);
    if (!file.exists) return {};
    const text = await file.text();
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function writeMeta(meta: Record<string, { originalUri: string; deletedAt: number }>) {
  try {
    const file = new FileSystem.File(TRASH_META);
    file.write(JSON.stringify(meta));
  } catch {}
}

export function useTrash() {
  const [files, setFiles] = useState<TrashFile[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    ensureTrashDir().then(() => {
      loadFiles();
      purgeExpired();
    });
  }, []);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const meta = await readMeta();
      const dir = new FileSystem.Directory(TRASH_DIR);
      const contents = dir.list();
      const trashFiles: TrashFile[] = contents
        .filter(item => item instanceof FileSystem.File && !item.name.startsWith('.'))
        .map(item => {
          const file = item as FileSystem.File;
          const info = meta[file.name] ?? { originalUri: '', deletedAt: Date.now() };
          return {
            name: file.name,
            uri: file.uri,
            size: file.size ?? 0,
            deletedAt: info.deletedAt,
            originalUri: info.originalUri,
          };
        })
        .sort((a, b) => b.deletedAt - a.deletedAt);
      setFiles(trashFiles);
    } catch {
      setFiles([]);
    } finally {
        setLoading(false);
      }
    }, []);

    async function moveToTrash(sourceUri: string, fileName: string, reload = true): Promise<boolean> {
    try {
      await ensureTrashDir();
      // Handle duplicate names in trash
      let destName = fileName;
      let destUri = TRASH_DIR + destName;
      let counter = 1;
      while (new FileSystem.File(destUri).exists) {
        const ext = fileName.includes('.') ? '.' + fileName.split('.').pop() : '';
        const base = fileName.includes('.') ? fileName.slice(0, fileName.lastIndexOf('.')) : fileName;
        destName = `${base}(${counter})${ext}`;
        destUri = TRASH_DIR + destName;
        counter++;
      }
      // Move file to trash
      // Handle both file:// and content:// URIs
      let srcPath = sourceUri;
      if (sourceUri.startsWith('content://')) {
        // Get real path from content URI
        const realPath = await RNFS.stat(sourceUri).then(s => s.path).catch(() => null);
        if (!realPath) return false;
        srcPath = realPath;
      } else {
        try {
          srcPath = decodeURIComponent(sourceUri.replace('file://', ''));
        } catch {
          srcPath = sourceUri.replace('file://', '');
        }
      }
      await RNFS.moveFile(
        srcPath,
        decodeURIComponent(destUri.replace('file://', ''))
      );
      // Update metadata
      const meta = await readMeta();
      meta[destName] = { originalUri: sourceUri, deletedAt: Date.now() };
      await writeMeta(meta);
      if (reload) await loadFiles();

      // After the move, never before: a failed move must not appear in the
      // log. Awaited so bulk callers cannot interleave writes.
      await recordActivity({
        action: 'trashed',
        name: fileName,
        from: readableFolder(sourceUri),
      });

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Moves many files to Trash in one go (the Cleaner's bulk clean).
   * The trash listing and its metadata are read and written once, not once
   * per file, so cost grows with the number of files rather than its square,
   * and the whole batch is one Activity log entry instead of hundreds.
   * Returns the URIs that were moved. If created is given, the names the
   * files were given inside the Trash are added to it, so exactly this batch
   * can be restored later (restoreMany), and nothing older.
   */
  async function moveManyToTrash(
    items: { uri: string; name: string }[],
    source: string,
    created?: string[],
  ): Promise<Set<string>> {
    const moved = new Set<string>();
    if (!items.length) return moved;
    await ensureTrashDir();
    const trashPath = decodeURIComponent(TRASH_DIR.replace('file://', ''));
    const taken = new Set<string>();
    try { (await RNFS.readDir(trashPath)).forEach(e => taken.add(e.name)); } catch {}
    const meta = await readMeta();
    const logged: { name: string; from?: string }[] = [];
    for (const item of items) {
      try {
        let destName = item.name;
        const dot = item.name.lastIndexOf('.');
        const base = dot > 0 ? item.name.slice(0, dot) : item.name;
        const ext = dot > 0 ? item.name.slice(dot) : '';
        for (let n = 1; taken.has(destName); n++) destName = `${base}(${n})${ext}`;
        const srcPath = (() => { try { return decodeURIComponent(item.uri.replace('file://', '')); } catch { return item.uri.replace('file://', ''); } })();
        await RNFS.moveFile(srcPath, `${trashPath}${destName}`);
        taken.add(destName);
        meta[destName] = { originalUri: item.uri, deletedAt: Date.now() };
        moved.add(item.uri);
        created?.push(destName);
        logged.push({ name: item.name, from: readableFolder(item.uri) });
        scanFile(srcPath).catch(() => {}); // the gallery forgets the old path
      } catch {}
    }
    await writeMeta(meta);
    await loadFiles();
    if (logged.length) {
      await recordActivity({
        action: 'trashed',
        name: logged[0].name,
        from: logged.length === 1 ? logged[0].from : undefined,
        count: logged.length,
        source,
        items: logged,
      });
    }
    return moved;
  }

  async function restoreFile(file: TrashFile, reload = true): Promise<'original' | 'downloads' | null> {
    try {
      const destUri = file.originalUri;
      const destPath = (() => { try { return decodeURIComponent(destUri.replace('file://', '')); } catch { return destUri.replace('file://', ''); } })();
      const srcPath = (() => { try { return decodeURIComponent(file.uri.replace('file://', '')); } catch { return file.uri.replace('file://', ''); } })();
      const destDir = destPath.substring(0, destPath.lastIndexOf('/'));
      const dirExists = await RNFS.exists(destDir);
      const restoredTo: 'original' | 'downloads' = dirExists ? 'original' : 'downloads';
      // Never onto a file that now has the old name: that one is kept, and
      // the restored file takes 'name (1).ext' beside it. The native move
      // refuses to overwrite as well, so a race cannot slip through.
      const finalPath = await freePath(
        dirExists ? destPath : `/storage/emulated/0/Download/${file.name}`,
      );
      await moveFileStream(srcPath, finalPath);
      try {
        await scanFile(finalPath);
      } catch {}
      const meta = await readMeta();
      delete meta[file.name];
      await writeMeta(meta);
      if (reload) await loadFiles();

      // Where it went matters most when it could not go home: the original
      // folder was gone, so the file is in Downloads and nowhere the user
      // would think to look.
      await recordActivity({
        action: 'restored',
        name: finalPath.slice(finalPath.lastIndexOf('/') + 1),
        from: 'Trash',
        to: readableFolder(finalPath),
        source: 'Trash',
      });

      return restoredTo;
    } catch {
      return null;
    }
  }

  /**
   * Restores the given Trash entries (their names inside the Trash) in one
   * go: one read and one write of the Trash list, and one Activity log
   * entry, however many files. Like restoreFile, never onto a file that now
   * has the old name, and to Download when the old folder is gone.
   * Returns how many were restored, and how many of those went to Download.
   */
  async function restoreMany(
    trashNames: string[],
    source: string = 'Trash',
    onProgress?: (done: number) => void,
  ): Promise<{ restored: number; toDownloads: number }> {
    if (!trashNames.length) return { restored: 0, toDownloads: 0 };
    let toDownloads = 0;
    let done = 0;
    const trashPath = decodeURIComponent(TRASH_DIR.replace('file://', ''));
    const meta = await readMeta();
    const folderExists = new Map<string, boolean>();
    const logged: { name: string; to?: string }[] = [];
    for (const name of trashNames) {
      const entry = meta[name];
      onProgress?.(++done);
      if (!entry) continue;
      try {
        const destPath = (() => { try { return decodeURIComponent(entry.originalUri.replace('file://', '')); } catch { return entry.originalUri.replace('file://', ''); } })();
        const destDir = destPath.substring(0, destPath.lastIndexOf('/'));
        if (!folderExists.has(destDir)) folderExists.set(destDir, await RNFS.exists(destDir));
        const home = folderExists.get(destDir);
        const finalPath = await freePath(home ? destPath : `/storage/emulated/0/Download/${name}`);
        await moveFileStream(`${trashPath}${name}`, finalPath);
        if (!home) toDownloads++;
        scanFile(finalPath).catch(() => {});
        delete meta[name];
        logged.push({ name: finalPath.slice(finalPath.lastIndexOf('/') + 1), to: readableFolder(finalPath) });
      } catch {}
    }
    await writeMeta(meta);
    await loadFiles();
    if (logged.length) {
      await recordActivity({
        action: 'restored',
        name: logged[0].name,
        from: 'Trash',
        to: logged.length === 1 ? logged[0].to : undefined,
        count: logged.length,
        source,
        items: logged,
      });
    }
    return { restored: logged.length, toDownloads };
  }

  async function deletePermanently(file: TrashFile): Promise<boolean> {
    try {
      const f = new FileSystem.File(file.uri);
      f.delete();
      const meta = await readMeta();
      delete meta[file.name];
      await writeMeta(meta);
      await loadFiles();

      await recordActivity({
        action: 'deleted',
        name: file.name,
        from: 'Trash',
        source: 'Trash',
      });

      return true;
    } catch {
      return false;
    }
  }

  async function emptyTrash(): Promise<void> {
    try {
      const dir = new FileSystem.Directory(TRASH_DIR);
      const contents = dir.list();
      for (const item of contents) {
        if (item instanceof FileSystem.File && !item.name.startsWith('.')) {
          item.delete();

          // Past this point nothing can recover the file, and Trash itself
          // no longer lists it. One entry per file rather than a count, so
          // the names survive.
          await recordActivity({
            action: 'deleted',
            name: item.name,
            from: 'Trash',
            source: 'Trash',
          });
        }
      }
      await writeMeta({});
      await loadFiles();
    } catch {}
  }

  async function purgeExpired() {
    try {
      const meta = await readMeta();
      const now = Date.now();
      const expiry = TRASH_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
      let changed = false;
      for (const [name, info] of Object.entries(meta)) {
        if (now - info.deletedAt > expiry) {
          try {
            const f = new FileSystem.File(TRASH_DIR + name);
            if (f.exists) f.delete();
            delete meta[name];
            changed = true;
          } catch {}
        }
      }
      if (changed) await writeMeta(meta);
    } catch {}
  }

  function formatDaysLeft(deletedAt: number): string {
    const days = TRASH_EXPIRY_DAYS - Math.floor((Date.now() - deletedAt) / 86400000);
    if (days <= 0) return 'Expiring soon';
    if (days === 1) return 'Expires tomorrow';
    return `Expires in ${days} days`;
  }

  return {
    files,
    loading,
    moveToTrash,
    moveManyToTrash,
    restoreFile,
    restoreMany,
    deletePermanently,
    emptyTrash,
    loadFiles,
    formatDaysLeft,
    trashDir: TRASH_DIR,
  };
}
