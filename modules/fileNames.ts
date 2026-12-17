/**
 * File-name rules shared by every rename in the app. Pure: no app imports,
 * so tests/fileNames.test.mjs runs them under plain Node.
 */

// An extension is a dot and 1-5 letters or digits with at least one letter:
// '.jpg', '.mp4', '.docx'. '.2024' in 'holiday.2024' is not one.
const EXTENSION = /^\.[a-z0-9]{1,5}$/i;

/** '.jpg' for 'photo.jpg'; '' for 'notes', '.nomedia' or 'holiday.2024'. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  const ext = name.slice(dot);
  return EXTENSION.test(ext) && /[a-z]/i.test(ext) ? ext : '';
}

/**
 * The name to rename to. If the user typed no extension, the file keeps its
 * own: 'Holiday' for 'IMG_1.jpg' becomes 'Holiday.jpg'. Without one, Android
 * no longer knows it is a photo or video and it drops out of every gallery
 * and category, so it seemed to vanish. A different extension the user did
 * type is kept as typed. Folders are never changed.
 */
export function withKeptExtension(typed: string, oldName: string, isDirectory = false): string {
  const name = typed.trim();
  if (isDirectory) return name;
  const oldExt = extensionOf(oldName);
  if (!oldExt || extensionOf(name)) return name;
  return name.replace(/\.+$/, '') + oldExt;
}

/**
 * True when only the capitals change: 'IMG.jpg' to 'img.jpg'. Shared storage
 * treats those as the same name, so the new name 'already exists' -- it is
 * this very file -- and the rename needs a step through a temporary name.
 */
export function isCaseOnlyChange(oldName: string, newName: string): boolean {
  return oldName !== newName && oldName.toLowerCase() === newName.toLowerCase();
}
