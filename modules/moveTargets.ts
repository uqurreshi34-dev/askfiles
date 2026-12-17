/**
 * Where each file in a batch move will land, decided BEFORE anything moves.
 *
 * Moves run a few at a time. Checking "is the name free?" just before each
 * move is not enough: two files called IMG_1.jpg from different folders can
 * both see the name free, both move, and the second silently replaces the
 * first. So every destination is claimed here, up front, in one pass:
 *
 *   - a name already on disk in the destination: the file is skipped
 *     (nothing is ever replaced);
 *   - a name another file in this batch already claimed: the file keeps
 *     both by taking 'name (1).ext', the same rule as Browse's multi-move;
 *   - names are compared ignoring case, because shared storage treats
 *     IMG.jpg and img.jpg as the same file.
 *
 * Pure, no app imports, so tests/moveTargets.test.mjs runs it under Node.
 */

export type TargetInput = { name: string; destinationDir: string };

export type Target =
  | { kind: 'move'; dst: string; finalName: string; renamed: boolean }
  | { kind: 'skip' };

function trimSlash(path: string): string {
  return path.replace(/\/+$/, '');
}

function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/**
 * @param existing names already in each destination folder, keyed by the
 *   folder path with no trailing slash. Read once per folder by the caller.
 */
export function assignTargets(items: TargetInput[], existing: Map<string, string[]>): Target[] {
  // Per folder: lower-cased names that are taken, on disk or by this batch.
  const onDisk = new Map<string, Set<string>>();
  const claimed = new Map<string, Set<string>>();
  // Where the '(n)' search starts for each folder and name, so a hundred
  // files with the same name cost a hundred steps, not a hundred squared.
  const nextIndex = new Map<string, number>();
  for (const [dir, names] of existing) {
    onDisk.set(trimSlash(dir), new Set(names.map(n => n.toLowerCase())));
  }

  return items.map(item => {
    const dir = trimSlash(item.destinationDir);
    const disk = onDisk.get(dir) ?? new Set<string>();
    let taken = claimed.get(dir);
    if (!taken) {
      taken = new Set(disk);
      claimed.set(dir, taken);
    }

    if (disk.has(item.name.toLowerCase())) return { kind: 'skip' };

    let finalName = item.name;
    if (taken.has(finalName.toLowerCase())) {
      const [base, ext] = splitName(item.name);
      const key = `${dir}\u0000${item.name.toLowerCase()}`;
      let n = nextIndex.get(key) ?? 1;
      do {
        finalName = `${base} (${n})${ext}`;
        n++;
      } while (taken.has(finalName.toLowerCase()));
      nextIndex.set(key, n);
    }
    taken.add(finalName.toLowerCase());
    return { kind: 'move', dst: `${dir}/${finalName}`, finalName, renamed: finalName !== item.name };
  });
}
