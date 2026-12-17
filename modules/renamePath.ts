import RNFS from 'react-native-fs';
import { isCaseOnlyChange } from '@/modules/fileNames';

/**
 * Renames a file or folder on disk. A change of capitals only ('IMG.jpg' to
 * 'img.jpg') goes through a hidden temporary name first: shared storage sees
 * both as one name, so a direct rename can do nothing or be refused. If the
 * second step fails, the file is put back under its old name.
 */
export async function renamePath(oldPath: string, newPath: string): Promise<void> {
  const slash = oldPath.lastIndexOf('/');
  const oldName = oldPath.slice(slash + 1);
  const newName = newPath.slice(newPath.lastIndexOf('/') + 1);
  if (!isCaseOnlyChange(oldName, newName)) {
    await RNFS.moveFile(oldPath, newPath);
    return;
  }
  const temp = `${oldPath.slice(0, slash + 1)}.askfiles-rename-${Date.now()}-${oldName}`;
  await RNFS.moveFile(oldPath, temp);
  try {
    await RNFS.moveFile(temp, newPath);
  } catch (error) {
    await RNFS.moveFile(temp, oldPath).catch(() => {});
    throw error;
  }
}
