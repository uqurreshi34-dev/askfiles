// Rename rules. Run with: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extensionOf, withKeptExtension, isCaseOnlyChange } from '../modules/fileNames.ts';

test('a rename with no extension keeps the file\'s own', () => {
  assert.equal(withKeptExtension('Holiday', 'IMG_1.jpg'), 'Holiday.jpg');
  assert.equal(withKeptExtension('clip', 'VID-1.mp4'), 'clip.mp4');
  assert.equal(withKeptExtension('  clip  ', 'VID-1.mp4'), 'clip.mp4');
  assert.equal(withKeptExtension('clip.', 'VID-1.mp4'), 'clip.mp4');
  assert.equal(withKeptExtension('holiday.2024', 'IMG_1.jpg'), 'holiday.2024.jpg');
  assert.equal(withKeptExtension('عطلة', 'IMG_1.jpg'), 'عطلة.jpg');
  assert.equal(withKeptExtension('छुट्टी', 'IMG_1.jpg'), 'छुट्टी.jpg');
});

test('an extension the user typed is kept as typed', () => {
  assert.equal(withKeptExtension('Holiday.jpg', 'IMG_1.jpg'), 'Holiday.jpg');
  assert.equal(withKeptExtension('notes.md', 'notes.txt'), 'notes.md');
  assert.equal(withKeptExtension('Holiday.JPG', 'IMG_1.jpg'), 'Holiday.JPG');
});

test('folders, files without an extension and dotfiles are left alone', () => {
  assert.equal(withKeptExtension('Photos 2024', 'Camera', true), 'Photos 2024');
  assert.equal(withKeptExtension('Photos', 'Camera.old', true), 'Photos');
  assert.equal(withKeptExtension('README', 'LICENSE'), 'README');
  assert.equal(withKeptExtension('.hidden', '.nomedia'), '.hidden');
});

test('what counts as an extension', () => {
  assert.equal(extensionOf('a.jpg'), '.jpg');
  assert.equal(extensionOf('a.tar.gz'), '.gz');
  assert.equal(extensionOf('a.mp4'), '.mp4');
  assert.equal(extensionOf('.nomedia'), '');
  assert.equal(extensionOf('a.'), '');
  assert.equal(extensionOf('a.2024'), '');
  assert.equal(extensionOf('a.toolongext'), '');
});

test('a capitals-only change is recognised', () => {
  assert.equal(isCaseOnlyChange('IMG++.jpg', 'img++.jpg'), true);
  assert.equal(isCaseOnlyChange('a.jpg', 'a.jpg'), false);
  assert.equal(isCaseOnlyChange('a.jpg', 'b.jpg'), false);
});
