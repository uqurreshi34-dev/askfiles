// Batch-move destination tests. Run with: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignTargets } from '../modules/moveTargets.ts';

const OLD = '/storage/emulated/0/old';

test('the exact failure: same names from different folders never share a destination', () => {
  // Two folders each holding ScreenShots_1..3: six files, one destination.
  const items = [];
  for (const folder of ['A', 'B']) {
    for (const n of [1, 2, 3]) items.push({ name: `ScreenShots_${n}.jpg`, destinationDir: OLD, folder });
  }
  const out = assignTargets(items, new Map());
  const dsts = out.map(t => t.kind === 'move' ? t.dst : null);
  assert.equal(new Set(dsts).size, 6, 'six different destinations');
  assert.deepEqual(out.slice(3).map(t => t.finalName), ['ScreenShots_1 (1).jpg', 'ScreenShots_2 (1).jpg', 'ScreenShots_3 (1).jpg']);
});

test('a name already in the folder is skipped, never replaced', () => {
  const out = assignTargets([{ name: 'a.jpg', destinationDir: OLD }], new Map([[OLD, ['a.jpg']]]));
  assert.deepEqual(out, [{ kind: 'skip' }]);
});

test('case is ignored, as shared storage does', () => {
  const out = assignTargets(
    [{ name: 'IMG.JPG', destinationDir: OLD }, { name: 'Img.jpg', destinationDir: OLD + '/' }],
    new Map([[OLD, ['img.jpg']]]),
  );
  assert.deepEqual(out.map(t => t.kind), ['skip', 'skip']);
  const out2 = assignTargets([{ name: 'IMG.jpg', destinationDir: OLD }, { name: 'img.jpg', destinationDir: OLD }], new Map());
  assert.equal(out2[1].finalName, 'img (1).jpg');
});

test('a renamed file never lands on a name already on disk', () => {
  const out = assignTargets(
    [{ name: 'a.jpg', destinationDir: OLD }, { name: 'a.jpg', destinationDir: OLD }],
    new Map([[OLD, ['a (1).jpg']]]),
  );
  assert.equal(out[0].finalName, 'a.jpg');
  assert.equal(out[1].finalName, 'a (2).jpg');
});

test('names without an extension, and different folders, are handled', () => {
  const out = assignTargets(
    [{ name: 'notes', destinationDir: OLD }, { name: 'notes', destinationDir: OLD }, { name: 'notes', destinationDir: '/x' }],
    new Map(),
  );
  assert.deepEqual(out.map(t => t.dst), [`${OLD}/notes`, `${OLD}/notes (1)`, '/x/notes']);
});

test('every destination in a big batch is unique, and it stays fast', () => {
  const items = Array.from({ length: 3000 }, (_, i) => ({ name: `IMG_${i % 50}.jpg`, destinationDir: OLD }));
  const started = performance.now();
  const out = assignTargets(items, new Map([[OLD, ['IMG_0.jpg']]]));
  const moved = out.filter(t => t.kind === 'move');
  assert.equal(new Set(moved.map(t => t.dst.toLowerCase())).size, moved.length);
  assert.equal(out.filter(t => t.kind === 'skip').length, 60);
  assert.ok(performance.now() - started < 500);
});
