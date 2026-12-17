/**
 * The one place file moves are carried out for the organiser and Ask AI.
 *
 * Every caller gets the same guarantees, in the same order:
 *
 *   1. destination folders are made first (and remembered if we made them),
 *   2. every destination is claimed before anything moves (moveTargets): a
 *      name already in the folder is skipped, and two files with the same
 *      name in one batch keep both ('name (1).jpg'). Without this, two
 *      same-named files moving at once could both see the name free and the
 *      second would replace the first -- which is how files were lost,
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
import { assignTargets } from '@/modules/moveTargets';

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
  /** Moved under a new name because another file in the batch had the same one. */
  renamed: number;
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
  let renamed = 0;
  let failed = 0;
  const moves: UndoMove[] = [];

  const dirs = [...new Set(planned.map(p => trimSlash(toPath(p.destinationDir))))];
  const folders = await prepareFolders(dirs);

  // What is already in each destination: one read per folder, not per file.
  const existing = new Map<string, string[]>();
  await Promise.all([...folders.ready].map(async dir => {
    try {
      existing.set(dir, (await RNFS.readDir(dir)).map(e => e.name));
    } catch {
      existing.set(dir, []);
    }
  }));

  // Every destination decided before the first move starts.
  const targets = assignTargets(
    planned.map(p => ({ name: p.name, destinationDir: trimSlash(toPath(p.destinationDir)) })),
    existing,
  );
  const work = planned.map((p, i) => ({ p, target: targets[i] }));

  await runWithConcurrency(work, async ({ p, target }) => {
    const dir = trimSlash(toPath(p.destinationDir));
    if (!folders.ready.has(dir)) {
      failed++;
      return;
    }
    if (target.kind === 'skip') {
      skipped++;
      return;
    }

    const src = toPath(p.uri);
    const dst = target.dst;

    if (src === dst) {
      skipped++;
      return;
    }

    try {
      if (await RNFS.exists(dst)) {
        // Something appeared there since the folder was read. Never replace it.
        skipped++;
        return;
      }
      await moveFileStream(p.uri, dst);
    } catch (error) {
      // The native move refuses to replace anything (DEST_EXISTS): that is a
      // skip, the file is untouched where it was.
      if (String(error).includes('DEST_EXISTS')) {
        skipped++;
        return;
      }
      console.warn('[AskFiles] move failed:', error);
      failed++;
      return;
    }

    try {
      await queuePathSync(p.uri, `file://${dst}`, target.finalName);
    } catch (error) {
      console.warn('[AskFiles] path-sync failed:', error);
    }
    await scanFile(dst).catch(error => console.warn('[AskFiles] media scan failed:', error));

    moves.push({ from: src, to: dst });
    moved++;
    if (target.renamed) renamed++;
  });

  // Logged whether or not the undo record can be saved: the files moved.
  await logMoves(moves, source);
  const undoable = await recordOrganisation(trimSlash(toPath(base)), moves, folders.created, source);

  return {
    moved,
    skipped,
    renamed,
    failed,
    failedFolders: folders.failed,
    createdFolders: folders.created,
    moves,
    undoable,
  };
}
