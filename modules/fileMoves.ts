/**
 * The one place file moves are carried out for the organiser and Ask AI.
 *
 * Every caller gets the same guarantees, in the same order:
 *
 *   1. destination folders are made first (and remembered if we made them),
 *   2. a file is never moved onto an existing file -- it is skipped,
 *   3. moves run a few at a time, never one huge burst,
 *   4. favourites, recents and tags follow the file (path sync), and the
 *      media scanner is told, so galleries see the new place,
 *   5. the whole run is one Activity log entry, and
 *   6. it is saved as the one undoable transaction (see organiseUndo).
 *
 * Callers decide WHAT to move; this decides HOW. Nothing here talks to a
 * model or reads a plan, so a bad plan can never reach a file without
 * first being turned into plain source and destination paths by its caller.
 */

import RNFS from 'react-native-fs';
import { createDirectory, moveFileStream } from 'file-reader';
import { scanFile } from '@/modules/share-module';
import { syncPathReferences } from '@/hooks/usePathSync';
import { toPath } from '@/utils/files';
import { logMoves, recordOrganisation, UndoMove } from '@/modules/organiseUndo';

/** One file to move: where it is, and the folder it should end up in. */
export type PlannedMove = {
  /** The file as a file:// URI or a plain path. */
  uri: string;
  /** The file's name; kept as it is in the destination. */
  name: string;
  /** Absolute path of the destination folder. Made if missing. */
  destinationDir: string;
};

export type MoveRunResult = {
  moved: number;
  skipped: number;
  failed: number;
  /** Destination folders that could not be made; their moves count as failed. */
  failedFolders: number;
  /** Absolute paths of the folders this run made. */
  createdFolders: string[];
  /** What actually moved, as absolute paths. */
  moves: UndoMove[];
  /** True when the run was saved as the undoable transaction. */
  undoable: boolean;
};

export type RunMovesOptions = {
  /** Activity log source, e.g. 'JARVIS'. */
  source: string;
  /** The folder the run is about, stored with the undo record. */
  base: string;
};

const MOVE_CONCURRENCY = 4;

/** Path sync writes shared stores, so it runs one at a time. */
let pathSyncQueue: Promise<unknown> = Promise.resolve();

function queuePathSync(oldPath: string, newPath: string, newName: string) {
  const task = pathSyncQueue.then(() => syncPathReferences(oldPath, newPath, newName));
  pathSyncQueue = task.catch(() => undefined);
  return task;
}

function trimSlash(path: string) {
  return path.replace(/\/+$/, '');
}

async function runWithConcurrency<T>(items: T[], worker: (item: T) => Promise<void>) {
  let next = 0;
  async function consume() {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MOVE_CONCURRENCY, items.length) }, consume),
  );
}

/** Makes each folder once; returns the ones that are ready and the ones made. */
async function prepareFolders(dirs: string[]) {
  const ready = new Set<string>();
  const created: string[] = [];
  let failed = 0;

  await Promise.all(dirs.map(async dir => {
    try {
      if (!(await RNFS.exists(dir))) {
        await createDirectory(dir);
        created.push(dir);
      }
      ready.add(dir);
    } catch {
      // Another move may have made it in the meantime.
      try {
        if (await RNFS.exists(dir)) {
          ready.add(dir);
          return;
        }
      } catch {}
      failed++;
    }
  }));

  return { ready, created, failed };
}

export async function runMoves(
  planned: PlannedMove[],
  { source, base }: RunMovesOptions,
): Promise<MoveRunResult> {
  let moved = 0;
  let skipped = 0;
  let failed = 0;
  const moves: UndoMove[] = [];

  const dirs = [...new Set(planned.map(p => trimSlash(toPath(p.destinationDir))))];
  const folders = await prepareFolders(dirs);

  await runWithConcurrency(planned, async p => {
    const dir = trimSlash(toPath(p.destinationDir));
    if (!folders.ready.has(dir)) {
      failed++;
      return;
    }

    const src = toPath(p.uri);
    const dst = `${dir}/${p.name}`;

    if (src === dst) {
      skipped++;
      return;
    }

    try {
      if (await RNFS.exists(dst)) {
        // Never overwrite: the file already there is not ours to replace.
        skipped++;
        return;
      }
      await moveFileStream(p.uri, dst);
    } catch (error) {
      console.warn('[AskFiles] move failed:', error);
      failed++;
      return;
    }

    try {
      await queuePathSync(p.uri, `file://${dst}`, p.name);
    } catch (error) {
      console.warn('[AskFiles] path-sync failed:', error);
    }
    await scanFile(dst).catch(error => console.warn('[AskFiles] media scan failed:', error));

    moves.push({ from: src, to: dst });
    moved++;
  });

  // Logged whether or not the undo record can be saved: the files moved.
  await logMoves(moves, source);
  const undoable = await recordOrganisation(trimSlash(toPath(base)), moves, folders.created, source);

  return {
    moved,
    skipped,
    failed,
    failedFolders: folders.failed,
    createdFolders: folders.created,
    moves,
    undoable,
  };
}
