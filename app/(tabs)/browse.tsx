import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { BackHandler } from 'react-native';
import { isVideoFile, VideoThumb } from '@/utils/videoThumb';
import { extractVideoFrames, labelImage } from '@/modules/scan-module';
import { StyleSheet, Text, View, TouchableOpacity, FlatList,
  ActivityIndicator, Image, Modal, TextInput, Alert,
  Animated, Pressable, KeyboardAvoidingView, Platform, ScrollView, useWindowDimensions, StatusBar, Keyboard
} from 'react-native';
import { useTags } from '@/hooks/useTags';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getMimeType, isImageFile, formatSize, getFileColor, formatDate, getFileIcon, toPath, getFriendlyPath, uniqueName, exifLines, ROOT_PATH } from '@/utils/files';
import { addRecent } from '@/hooks/useRecents';
import * as IntentLauncher from 'expo-intent-launcher';
import { useVault } from '@/hooks/useVault';
import { usePro } from '@/hooks/usePro';
import { addFavourite, removeFavourite, isFavourite, useFavourites } from '@/hooks/useFavourites';
import RNFS from 'react-native-fs';
import { useTheme } from '@/hooks/useTheme';
import { keyboardClosed } from '@/utils/keyboard';
import { useLanguage } from '@/modules/appLanguage';
import { commonText } from '@/modules/i18n/common';
import { filesText } from '@/modules/i18n/files';
import { listStrings } from '@/modules/i18n/common';
import { shareFiles, openFile as openFileNative, printImage, printPdf, copyImageToClipboard } from '@/modules/share-module';
import { useTrash } from '@/hooks/useTrash';
import { DocIndexer } from '@/modules/doc-indexer';
import { shareFileViaWifi, WIFI_NO_NETWORK, deleteDirectory, readDirectory, countFolder, copyFileStream, moveFileStream, addCopyProgressListener, zipFiles, unzipFile, zipFilesWithPassword, unzipFileWithPassword, statFiles, createDirectory, writeTextFile, getShowHidden, setShowHidden as setShowHiddenNative, moveFolderRecursive, copyFolderRecursive, checkDuplicates, readTextPreview, readDocxPreview } from 'file-reader';
import { scanFile } from '@/modules/share-module';
import QRCode from 'react-native-qrcode-svg';
import { getStorageVolumes, getPinnedFolders, setPinnedFolders, getPendingBrowsePath } from '@/modules/storage-stats';
import * as Haptics from 'expo-haptics';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useBookmarks, addBookmark, removeBookmark, isBookmarkedSync } from '@/hooks/useBookmarks';
import { batchRename } from 'file-reader';
import { recordActivity, readableFolder, logRenames } from '@/modules/activityLog';
import { withKeptExtension, isCaseOnlyChange } from '@/modules/fileNames';
import { renamePath } from '@/modules/renamePath';
import { getMediaInfo } from 'media-store';
import FileDetailsModal from '@/components/FileDetailsModal';
import { useBottomSheet } from '@/hooks/useBottomSheet';
import { createPdfFromImages, addPdfProgressListener, extractPdfPages, mergePdfs } from '@/modules/pdf-creator';
import { extractTextFromImage } from '@/modules/scan-module';
import * as Clipboard from 'expo-clipboard';
import { extract7z } from 'archive-extractor'
import { syncPathReferences, syncPathReferencesMany } from '@/hooks/usePathSync';
import { useFileTags } from '@/hooks/useFileTags';
import TagPickerModal from '@/components/TagPickerModal';
import VideoPlayerModal from '@/components/VideoPlayerModal';
import { recordOpen, getStats } from 'file-stats';
import { BrowseListView } from 'browse-list';
import { TextEditorView } from 'text-editor';
import FolderPickerModal from '@/components/FolderPickerModal';
import { MediaViewerView } from '@/modules/media-viewer';
import JarvisOrganiseButton from '@/components/JarvisOrganiseButton';
import { arSpacing } from '@/utils/arabicText';

interface FileItem {
  name: string;
  uri: string;
  isDirectory: boolean;
  size: number;
  date: number;
}

const dirCacheStore: Record<string, FileItem[]> = {};
const folderCountsStore: Record<string, number> = {};
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export default function BrowseScreen() {
  const { colors } = useTheme();
  const { moveToTrash } = useTrash();
  const { initialPath } = useLocalSearchParams<{ initialPath?: string }>();
  const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = useWindowDimensions();
  const [items, setItems] = useState<FileItem[]>([]);
  const startPath = initialPath ?? ROOT_PATH;
  const [currentPath, setCurrentPath] = useState(startPath);
  const [breadcrumbs, setBreadcrumbs] = useState<{ name: string; path: string }[]>(
    initialPath
      ? [{ name: 'Storage', path: ROOT_PATH }, { name: 'Music', path: initialPath }]
      : [{ name: 'Storage', path: ROOT_PATH }]
  );
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<FileItem | null>(null);
  const { addToVault, vaultHas, vaultFileNames } = useVault();
  const { isPro } = usePro();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchActive, setSearchActive] = useState(false);
  const searchRef = useRef<TextInput>(null);
  const [showSheet, setShowSheet] = useState(false);
  const [showRename, setShowRename] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [fileSize, setFileSize] = useState<string | null>(null);
  const [isFav, setIsFav] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [showZipPassword, setShowZipPassword] = useState(false);
  const [zipPasswordValue, setZipPasswordValue] = useState('');
  const [showUnzipPassword, setShowUnzipPassword] = useState(false);
  const [unzipPasswordValue, setUnzipPasswordValue] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedUris, setSelectedUris] = useState<Set<string>>(new Set());
  const [selectedItemsMap, setSelectedItemsMap] = useState<Map<string, FileItem>>(new Map());
  const [showPicker, setShowPicker] = useState(false);
  const [pickerMode, setPickerMode] = useState<'copy' | 'move'>('copy');
  const [pickerPath, setPickerPath] = useState(ROOT_PATH);
  const [pickerItems, setPickerItems] = useState<FileItem[]>([]);
  const [pickerFiles, setPickerFiles] = useState<FileItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [copyProgress, setCopyProgress] = useState<number | null>(null);
  const [multiPasting, setMultiPasting] = useState(false);
  const [multiPasteMode, setMultiPasteMode] = useState<'copy' | 'move'>('copy');
  const [multiPasteProgress, setMultiPasteProgress] = useState<{ current: number; total: number; name: string } | null>(null);
  const [vaulting, setVaulting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletingFolder, setDeletingFolder] = useState(false);
  const [deletingCount, setDeletingCount] = useState(0);
  const [deletingTotal, setDeletingTotal] = useState(0);
  const [vaultingTotal, setVaultingTotal] = useState(0);
  const sharingRef = useRef(false);
  const pendingItem = useRef<FileItem | null>(null);
  const pendingMultiItems = useRef<FileItem[]>([]);
  const dupeAction = useRef<'skip' | 'replace'>('skip');
  const { sheetAnim, panResponder, animateOpen, closeSheet } = useBottomSheet(() => {
    setShowSheet(false);
    setSelectedItem(null);
    setShowRename(false);
    setRenameValue('');
  });
  const router = useRouter();
  const lang = useLanguage();
  const tc = commonText(lang);
  const tf = filesText(lang);
  const insets = useSafeAreaInsets();
  const [openingUri, setOpeningUri] = useState<string | null>(null);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [movingUri, setMovingUri] = useState<string | null>(null);
  const [playerUri, setPlayerUri] = useState<string | null>(null);
  const [folderCounts, setFolderCounts] = useState<Record<string, number>>({});
  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [volumes, setVolumes] = useState<{ name: string; path: string; type: string }[]>([]);
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showNewTextFile, setShowNewTextFile] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [textFileContent, setTextFileContent] = useState('');
  const [creatingItem, setCreatingItem] = useState(false);
  type SortKey = 'name_asc' | 'name_desc' | 'size_desc' | 'size_asc' | 'date_desc' | 'date_asc';
  const [sortKey, setSortKey] = useState<SortKey>('name_asc');
  const [showSortSheet, setShowSortSheet] = useState(false);
  const [editingFile, setEditingFile] = useState<FileItem | null>(null);
  const [editorListening, setEditorListening] = useState(false);
  const [editorMicTooltip, setEditorMicTooltip] = useState(false);
  const [isBkmk, setIsBkmk] = useState(false);
  const { bookmarks } = useBookmarks();
  const [videoSummaryVisible, setVideoSummaryVisible] = useState(false);
  const [videoFrames, setVideoFrames] = useState<{ path: string; timestampMs: number }[]>([]);
  const [videoLabels, setVideoLabels] = useState<string[]>([]);
  const [loadingVideoSummary, setLoadingVideoSummary] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const showHiddenRef = useRef(false);
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [showMultiRename, setShowMultiRename] = useState(false);
  const [multiRenameBase, setMultiRenameBase] = useState('');
  const [multiRenamePickerVisible, setMultiRenamePickerVisible] = useState(false);
  const [multiRenaming, setMultiRenaming] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [detailsData, setDetailsData] = useState<{ label: string; value: string }[]>([]);
  const [detailsName, setDetailsName] = useState('');
  const [creatingPdf, setCreatingPdf] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{ current: number; total: number } | null>(null);
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [mergingPdf, setMergingPdf] = useState(false);
  const [extractingText, setExtractingText] = useState(false);
  const [extractedText, setExtractedText] = useState<string | null>(null);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [txtPreview, setTxtPreview] = useState<string | null>(null);
  const [dragCount, setDragCount] = useState(0);
  const { favourites } = useFavourites();
  const favUriList = useMemo(() => favourites.map(f => f.uri), [favourites]);
  const { fileTags: allFileTags } = useFileTags();
  const selectedTagCount = allFileTags.find(f => f.uri === selectedItem?.uri)?.tagIds.length ?? 0;
  const [detailsTitle, setDetailsTitle] = useState(tc.fileInfo);
  const { tags } = useTags();
  const fileTagsMap = useMemo(() => {
    const m: Record<string, string[]> = {};
    allFileTags.forEach(f => { if (f.tagIds.length) m[f.uri] = f.tagIds; });
    return m;
  }, [allFileTags]);

  useEffect(() => {
    getStorageVolumes().then((volumes: any) => setVolumes(volumes));
  }, []);

  useFocusEffect(useCallback(() => {
    loadDirectory(currentPath);
  }, [currentPath]));

  useFocusEffect(useCallback(() => {
    const path = getPendingBrowsePath();
    if (path) {
      const folderName = decodeURIComponent(path.replace(/\/$/, '').split('/').pop() ?? 'Folder');
      setCurrentPath(path);
      setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }, { name: folderName, path }]);
    }
  }, []));

  useEffect(() => {
    const hidden = getShowHidden();
    setShowHidden(hidden);
    showHiddenRef.current = hidden;
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (breadcrumbs.length > 1) {
        navigateToBreadcrumb(breadcrumbs.length - 2);
        return true; // handled — go up one level
      }
      return false; // at root — let system handle, exits browse
    });
    return () => sub.remove();
  }, [breadcrumbs]);

  function toggleHidden() {
    const next = !showHidden;
    setShowHidden(next);
    showHiddenRef.current = next;
    setShowHiddenNative(next);
    Object.keys(dirCacheStore).forEach(k => delete dirCacheStore[k]);
    loadDirectory(currentPath, next);
  }
  

  function updateFolderCount(folder: FileItem, hidden: boolean) {
    const folderPath = toPath(folder.uri);
    if (folderPath.includes('/Android/data')) return;
    countFolder(folderPath, hidden)
      .then(count => {
        folderCountsStore[folder.uri] = count;
        setFolderCounts(prev => {
          const next = { ...prev, [folder.uri]: count };
          return next;
        });
      })
      .catch(() => {});
  }

  async function openSheet(item: FileItem) {
    // Wait for a keyboard left open from searching to finish closing: a sheet
    // opened while it slid away measured itself too short in landscape, and
    // options like Delete could not be scrolled to.
    await keyboardClosed();
    setTxtPreview(null);
    setSelectedItem(item);
    setFileSize(null);
    setShowRename(false);
    setRenameValue('');
    setShowSheet(true);
    setIsFav(await isFavourite(item.uri));
    setIsBkmk(item.isDirectory ? isBookmarkedSync(item.uri) : false);
    animateOpen();
    if (!item.isDirectory) {
      try {
        const file = new FileSystem.File(item.uri);
        setFileSize(formatSize(file.size ?? 0));
      } catch {
        setFileSize(tf.unknown);
      }
      const lowerName = item.name.toLowerCase();
      if (lowerName.endsWith('.txt')) {
          readTextPreview(toPath(item.uri)).then(setTxtPreview).catch(() => setTxtPreview(null));
      } else if (lowerName.endsWith('.pdf')) {
          DocIndexer.getPdfPreview(toPath(item.uri)).then(text => setTxtPreview(text || null)).catch(() => setTxtPreview(null));
      } else if (lowerName.endsWith('.docx')) {
        readDocxPreview(toPath(item.uri)).then(setTxtPreview).catch(() => setTxtPreview(null));
      }
    }
  }

  async function loadDirectory(path: string, hiddenOverride?: boolean) {
    const hidden = hiddenOverride ?? showHiddenRef.current;
    if (dirCacheStore[path]) {
      setItems(dirCacheStore[path]);
      setLoading(false);
      readDirectory(toPath(path), hidden).then(fileItems => {
        dirCacheStore[path] = fileItems;
        setItems(fileItems);
        const dirs = fileItems.filter(f => f.isDirectory);
        let i = 0;
        const pump = () => {
          dirs.slice(i, i + 8).forEach(folder => updateFolderCount(folder, hidden));
          i += 8;
          if (i < dirs.length) setTimeout(pump, 50);
        };
        pump();
      }).catch(() => {});
      return;
    }
  
    setLoading(true);
    try {
      const fileItems = await readDirectory(toPath(path), hidden);
      dirCacheStore[path] = fileItems;
      setItems(fileItems);
      const dirs = fileItems.filter(f => f.isDirectory);
      let i = 0;
      const pump = () => {
        dirs.slice(i, i + 8).forEach(folder => updateFolderCount(folder, hidden));
        i += 8;
        if (i < dirs.length) setTimeout(pump, 50);
      };
      pump();
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  async function openFile(item: FileItem) {
    await addRecent({ name: item.name, uri: item.uri, openedAt: Date.now() });
    recordOpen(item.uri);
    if (isImageFile(item.name)) {
      setViewerUri(item.uri);
      return;
    }
    if (isVideoFile(item.name)) {
      setPlayerUri(item.uri);
      return;
    }
    setOpeningUri(item.uri);
    const mime = getMimeType(item.name);
    try {
      const filePath = toPath(item.uri);
      await openFileNative(filePath, mime);
    } catch (e) {
      // Fallback: original cache copy path for files not indexed by MediaStore
      try {
        const cachePath = `${RNFS.CachesDirectoryPath}/${item.name}`;
        const srcPath = toPath(item.uri);
        await RNFS.copyFile(srcPath, cachePath);
        await openFileNative(cachePath, mime);
      } catch{} 
    } finally {
      setOpeningUri(null);
    }
  }

  function navigateTo(item: FileItem) {
    if (item.isDirectory) {
      setCurrentPath(item.uri);
      setBreadcrumbs(prev => [...prev, { name: item.name, path: item.uri }]);
      setSearchQuery('');
      setSearchActive(false);
    } else {
      openFile(item);
    }
  }

  function navigateToBreadcrumb(index: number) {
    const crumb = breadcrumbs[index];
    setBreadcrumbs(prev => prev.slice(0, index + 1));
    setCurrentPath(crumb.path);
    setSearchQuery('');
    setSearchActive(false);
  }

  async function handleCreatePdf() {
    const files = Array.from(selectedItemsMap.values()).filter(f => isImageFile(f.name));
    if (files.length === 0) {
      Alert.alert(tf.noImagesSelected, tf.selectOneImage);
      return;
    }
    const imagePaths = files.map(f => toPath(f.uri));
    const timestamp = Date.now();
    const outputPath = `/storage/emulated/0/Documents/Scans/AskFiles_${timestamp}.pdf`;
    setCreatingPdf(true);
    setPdfProgress({ current: 0, total: files.length });
    const sub = addPdfProgressListener((event) => {
      setPdfProgress({ current: event.current, total: event.total });
    });
    try {
      await createPdfFromImages(imagePaths, outputPath);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(tf.pdfCreated, tf.imagesSavedScans(files.length));
      setSelectMode(false);
      setSelectedUris(new Set());
      setSelectedItemsMap(new Map());
    } catch (e) {
      Alert.alert(tc.error, tf.couldNotCreatePdf);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      sub.remove();
      setCreatingPdf(false);
      setPdfProgress(null);
    }
  }
  
  async function handleExtractPdf() {
    if (!selectedItem) return;
    const fileName = selectedItem.name.replace(/\.pdf$/i, '');
    const outputDir = `/storage/emulated/0/Documents/Scans/${fileName}_pages`;
    closeSheet();
    setExtractingPdf(true);
    setPdfProgress({ current: 0, total: 0 });
    const sub = addPdfProgressListener((event) => {
      setPdfProgress({ current: event.current, total: event.total });
    });
    try {
      const paths = await extractPdfPages(toPath(selectedItem.uri), outputDir);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(tf.extracted, tf.pagesSaved(paths.length, fileName));
    } catch (e) {
      Alert.alert(tc.error, tf.couldNotExtractPages);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      sub.remove();
      setExtractingPdf(false);
      setPdfProgress(null);
    }
  }
  
  async function handleMergePdfs() {
    const files = Array.from(selectedItemsMap.values());
    const pdfs = files.filter(f => f.name.toLowerCase().endsWith('.pdf'));
    const nonPdfs = files.filter(f => !f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length < 2) {
      Alert.alert(tf.notEnoughPdfs, tf.selectTwoPdfs);
      return;
    }
    const proceed = async () => {
      setShowMoreSheet(false);
      const timestamp = Date.now();
      const outputPath = `/storage/emulated/0/Documents/Scans/AskFiles_merged_${timestamp}.pdf`;
      setMergingPdf(true);
      setPdfProgress({ current: 0, total: pdfs.length });
      const sub = addPdfProgressListener((event) => {
        setPdfProgress({ current: event.current, total: event.total });
      });
      try {
        await mergePdfs(pdfs.map(f => toPath(f.uri)), outputPath);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert(tf.merged, tf.pdfsMerged(pdfs.length));
        setSelectMode(false);
        setSelectedUris(new Set());
        setSelectedItemsMap(new Map());
      } catch (e) {
        Alert.alert(tc.error, tf.couldNotMergePdfs);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      } finally {
        sub.remove();
        setMergingPdf(false);
        setPdfProgress(null);
      }
    };
    if (nonPdfs.length > 0) {
      Alert.alert(
        tf.mixedSelection,
        tf.mixedPdfMsg(pdfs.length, nonPdfs.length),
        [
          { text: tc.cancel, style: 'cancel' },
          { text: tf.mergePdfs, onPress: proceed },
        ]
      );
    } else {
      proceed();
    }
  }
  
  async function handleExtractText() {
    if (!selectedItem) return;
    closeSheet();
    setExtractingText(true);
    try {
      const text = await extractTextFromImage(toPath(selectedItem.uri));
      setExtractedText(text.trim() || '');
    } catch {
      Alert.alert(tc.error, tf.couldNotExtractText);
    } finally {
      setExtractingText(false);
    }
  }

  async function handleShare() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!selectedItem) return;
    closeSheet();
    try {
      await Sharing.shareAsync(selectedItem.uri, { mimeType: getMimeType(selectedItem.name), dialogTitle: selectedItem.name });
    } catch (e) {}
  }

  async function handleShareViaQr() {
    if (!selectedItem) return;
    closeSheet();
    try {
      // A link to this one file only, not the whole phone, and it expires after an hour.
      const fileUrl = await shareFileViaWifi(selectedItem.uri.replace('file://', ''));
      setQrUrl(fileUrl);
      setQrModalVisible(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch (e: any) {
      if (e?.code === WIFI_NO_NETWORK) {
        Alert.alert(tf.noWifi, tf.connectWifi);
      } else {
        Alert.alert(tc.error, tf.couldNotStartWifi);
      }
    }
  }

  async function handleCopyImage() {
    if (!selectedItem) return;
    try {
      await copyImageToClipboard(toPath(selectedItem.uri), 'image/*');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(tf.copied, tf.imageCopied);
      closeSheet();
    } catch {
      Alert.alert(tc.error, tf.couldNotCopyImage);
    }
  }

  async function handleToggleFavourite() {
    if (!selectedItem || selectedItem.isDirectory) return;
    if (isFav) {
      await removeFavourite(selectedItem.uri);
      setIsFav(false);
      Alert.alert(tf.removed, tf.removedFromFav(selectedItem.name));
    } else {
      await addFavourite({ name: selectedItem.name, uri: selectedItem.uri });
      setIsFav(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Alert.alert(tf.added, tf.addedToFav(selectedItem.name));
    }
  }

  async function handleToggleBookmark() {
    if (!selectedItem || !selectedItem.isDirectory) return;
    if (isBkmk) {
      await removeBookmark(selectedItem.uri);
      setIsBkmk(false);
    } else {
      await addBookmark({ name: selectedItem.name, path: selectedItem.uri });
      setIsBkmk(true);
    }
  }

  async function handlePrint() {
    if (!selectedItem || selectedItem.isDirectory) return;
    const item = selectedItem;
    closeSheet();
    try {
      const filePath = toPath(item.uri);
      const ext = item.name.split('.').pop()?.toLowerCase() ?? '';
      if (ext === 'pdf') {
        await printPdf(filePath);
      } else {
        await printImage(filePath);
      }
    } catch {
      Alert.alert(tf.printFailed, tf.couldNotPrint);
    }
  }

  async function handleVideoSummary() {
    if (!selectedItem) return;
    closeSheet();
    setLoadingVideoSummary(true);
    setVideoSummaryVisible(true);
    try {
      const frames = await extractVideoFrames(toPath(selectedItem.uri), 4);
      setVideoFrames(frames);
      const allLabels: string[] = [];
      for (const frame of frames) {
        const labels = await labelImage(frame.path);
        labels.forEach(l => { if (!allLabels.includes(l)) allLabels.push(l); });
      }
      setVideoLabels(allLabels.slice(0, 8));
    } catch {
      Alert.alert(tc.error, tf.couldNotSummarise);
      setVideoSummaryVisible(false);
    } finally {
      setLoadingVideoSummary(false);
    }
  }

  async function handleToggleHidden() {
    if (!selectedItem) return;
    const item = selectedItem;
    const isHidden = item.name.startsWith('.');
    const newName = isHidden ? item.name.slice(1) : '.' + item.name;
    const uri = item.uri.endsWith('/') ? item.uri.slice(0, -1) : item.uri;
    const parentPath = uri.substring(0, uri.lastIndexOf('/') + 1);
    const newUri = parentPath + newName;

    const doRename = async () => {
      closeSheet();
      setLoading(true);
      try {
        const destExists = await RNFS.exists(toPath(newUri));
        if (destExists) {
          Alert.alert(tf.nameTaken, tf.fileNamedExistsFolder(newName));
          return;
        }
        await RNFS.moveFile(toPath(item.uri), toPath(newUri));
        await syncPathReferences(item.uri, newUri, newName);
        // Register the new path, then clear the old one — scanning a path that
        // no longer exists makes MediaStore drop the stale row.
        await scanFile(toPath(newUri)).catch(() => {});
        await scanFile(toPath(item.uri)).catch(() => {});
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        delete dirCacheStore[currentPath];
        await loadDirectory(currentPath);
      } catch {
        Alert.alert(tc.error, tf.couldNotHideMsg(isHidden));
      } finally {
        setLoading(false);
      }
    };

    if (isHidden) {
      doRename();
    } else {
      Alert.alert(
        item.isDirectory ? tf.hideFolder : tf.hideFile,
        tf.hideMsg(item.name, item.isDirectory),
        [
          { text: tc.cancel, style: 'cancel' },
          { text: tf.hide, onPress: doRename },
        ]
      );
    }
  }

  async function handleMoveToVault() {
    if (!selectedItem || selectedItem.isDirectory) return;
    Alert.alert(
      tf.moveToVault,
      tf.moveOneToVaultMsg(selectedItem.name),
      [
        { text: tc.cancel, style: 'cancel' },
        {
          text: tf.moveToVault,
          onPress: async () => {
            const uri = selectedItem.uri;
            const name = selectedItem.name;
            closeSheet();
            // Before setMovingUri, not after: the early return below would
            // otherwise leave the row spinning for ever.
            if (await vaultHas(name)) {
              Alert.alert(
                tf.alreadyInVault,
                tf.alreadyInVaultMsg(name)
              );
              return;
            }
            setMovingUri(uri);
            const ok = await addToVault(uri, name);
            setMovingUri(null);
            if (ok) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              DocIndexer.removeFromIndex(uri);
              await loadDirectory(currentPath);
              Alert.alert(tf.movedToVault, tf.isNowSecured(name));
            } else {
              Alert.alert(tc.error, tf.couldNotVault);
            }
          },
        },
      ]
    );
  }

  async function requestManagePermission() {
    try {
      await IntentLauncher.startActivityAsync('android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION', { data: 'package:com.askfiles.mobile' });
    } catch {
      try {
        await IntentLauncher.startActivityAsync('android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION');
      } catch (e) {
      }
    }
  }

  async function handleDelete(swipeItem?: FileItem) {
    const item = swipeItem ?? selectedItem;
    const fromSwipe = !!swipeItem;
    if (!item) return;
    if (item.isDirectory) {
      const count = await countFolder(toPath(item.uri));
      if (count > 0) {
        Alert.alert(
          tf.folderNotEmpty,
          tf.folderNotEmptyMsg(item.name, count)
        );
        return;
      }
      Alert.alert(tf.deleteFolder, tf.deleteOneMsg(item.name), [
        { text: tc.cancel, style: 'cancel' },
        { text: tc.delete, style: 'destructive', onPress: async () => {
          try {
            closeSheet();
            setDeleting(true);
            setDeletingFolder(true);
            await new Promise(resolve => setTimeout(resolve, 100));
            await deleteDirectory(toPath(item.uri));
            // Folders never go to Trash, so this entry is the only record.
            await recordActivity({
              action: 'deleted',
              name: item.name,
              from: readableFolder(item.uri),
              isFolder: true,
              source: 'Browse',
            });
            setDeleting(false);
            setDeletingFolder(false);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            await loadDirectory(currentPath);
          } catch {
            Alert.alert(tf.permissionNeeded, tf.needFullAccessDelete, [
              { text: tc.cancel, style: 'cancel' },
              { text: tf.openSettings, onPress: requestManagePermission },
            ]);
            setDeleting(false);
            setDeletingFolder(false);
          }
        }},
      ]);
    } else {
      if (!fromSwipe) {
        closeSheet();
        const confirmed = await new Promise<boolean>(resolve =>
          Alert.alert(tf.moveToTrash, tf.trashOneMsg(item.name), [
            { text: tc.cancel, style: 'cancel', onPress: () => resolve(false) },
            { text: tf.moveToTrash, style: 'destructive', onPress: () => resolve(true) },
          ])
        );
        if (!confirmed) return;
      }
      setDeleting(true);
      setDeletingCount(1);
      const ok = await moveToTrash(item.uri, item.name);
      if (ok) {
        await removeFavourite(item.uri);
        DocIndexer.removeFromIndex(item.uri);
        await loadDirectory(currentPath);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        Alert.alert(tc.error, tf.couldNotTrash);
      }
      setDeleting(false);
      setDeletingCount(0);
    }
  }

  const pendingUnzipItem = useRef<FileItem | null>(null);

  async function handleUnzip(password?: string) {
    if (password === undefined) {
      if (!selectedItem) return;
      // Both zip and 7z now go through the same password modal.
      // The modal itself stays generic; handleUnzip branches on
      // extension only when it actually calls the native extractor.
      pendingUnzipItem.current = selectedItem;
      closeSheet();
      setUnzipPasswordValue('');
      setShowUnzipPassword(true);
      return;
    }
    const item = pendingUnzipItem.current;
    if (!item) return;
    const ext = item.name.split('.').pop()?.toLowerCase();
    setShowUnzipPassword(false);
    setZipping(true);
    try {
      const srcPath = toPath(item.uri);
      if (ext === '7z') {
        const destDir = srcPath.substring(0, srcPath.lastIndexOf('/') + 1) + item.name.replace(/\.7z$/i, '') + '/';
        await extract7z(srcPath, destDir, password.length > 0 ? password : undefined);
        await loadDirectory(currentPath);
        Alert.alert(tf.extracted, tf.extractedTo(item.name.replace(/\.7z$/i, '')));
        pendingUnzipItem.current = null;
        return;
      }
      const destDir = srcPath.substring(0, srcPath.lastIndexOf('/') + 1) + item.name.replace(/\.zip$/i, '') + '/';
      if (password.length > 0) {
        await unzipFileWithPassword(srcPath, destDir, password);
      } else {
        await unzipFile(srcPath, destDir);
      }
      await loadDirectory(currentPath);
      Alert.alert(tf.extracted, tf.extractedTo(item.name.replace(/\.zip$/i, '')));
      pendingUnzipItem.current = null;
    } catch (e: any) {
      if (e?.message?.includes('WRONG_PASSWORD')) {
        setShowUnzipPassword(false);
        setTimeout(() => {
          Alert.alert(tf.incorrectPassword, tf.wrongPassword, [
            { text: tf.tryAgain, onPress: () => setShowUnzipPassword(true) }
          ]);
        }, 300);
        return;
      }
      Alert.alert(tc.error, ext === '7z' ? tf.couldNotExtract7z : tf.couldNotExtractZip);
    } finally {
      setZipping(false);
    }
  }

  async function handleMultiZip(password?: string) {
    if (selectedItemsMap.size === 0) return;
    const selectedFiles = Array.from(selectedItemsMap.values()).filter(f => !f.name.toLowerCase().endsWith('.zip') && !f.isDirectory);
    if (selectedFiles.length === 0) {
      Alert.alert(tf.noFilesToZip, tf.cantZip);
      return;
    }
    const srcPaths = selectedFiles.map(f => toPath(f.uri));
    if (password === undefined) {
      setZipPasswordValue('');
      setShowZipPassword(true);
      return;
    }
    setSelectMode(false);
    setSelectedUris(new Set());
    setSelectedItemsMap(new Map());
    setShowZipPassword(false);
    setZipping(true);
    try {
      const zipName = `AskFiles_${Date.now()}.zip`;
      const destPath = toPath(currentPath) + zipName;
      if (password.length > 0) {
        await zipFilesWithPassword(srcPaths, destPath, password);
      } else {
        await zipFiles(srcPaths, destPath);
      }
      await scanFile(destPath).catch(() => {});
      await loadDirectory(currentPath);
      Alert.alert(tf.zipped, tf.zippedMsg(zipName, selectedFiles.length, password.length > 0));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      Alert.alert(tc.error, tf.couldNotZip);
    } finally {
      setZipping(false);
    }
  }

  async function handleMultiShare() {
    if (sharingRef.current) return;
    sharingRef.current = true;
    setSharing(true);
    const files = Array.from(selectedItemsMap.values()).filter(f => !f.isDirectory);
    try {
      const paths: string[] = [];
      for (const file of files) {
        paths.push(toPath(file.uri));
      }
      const mimeType = files.length === 1 ? getMimeType(files[0].name) : '*/*';
      await shareFiles(paths, mimeType);
    } catch {}
    finally { sharingRef.current = false; setSharing(false); }
  }
  
  async function handleMultiVault() {
    if (!isPro) {
      Alert.alert(tc.proFeature, tf.proVaultMsg, [
        { text: tf.notNow, style: 'cancel' },
        { text: tf.upgrade, onPress: () => router.push('/(tabs)/cloud') },
      ]);
      return;
    }
    const selected = Array.from(selectedItemsMap.values());
    const files = selected.filter(f => !f.isDirectory);
    const folders = selected.filter(f => f.isDirectory);

    if (files.length === 0) {
      Alert.alert(tf.cantVaultFolders, tf.vaultFilesOnly);
      return;
    }

    const message = folders.length > 0
      ? tf.moveNToVaultSkip(files.length, folders.length)
      : tf.moveNToVault(files.length);

    Alert.alert(tf.moveToVault, message, [
      { text: tc.cancel, style: 'cancel' },
      { text: tf.move, onPress: async () => {
        setVaulting(true);
        setVaultingTotal(files.length);
        await new Promise(r => requestAnimationFrame(() => r(null)));
        // One directory read for the whole batch. Checking each file
        // individually would be 200 filesystem calls for 200 files.
        const taken = await vaultFileNames();
        let moved = 0, failed = 0;
        const clashed: string[] = [];

        for (const file of files) {
          if (taken.has(file.name)) { clashed.push(file.name); continue; }

          const ok = await addToVault(file.uri, file.name, false);
          if (ok) {
            moved++;
            taken.add(file.name);
            DocIndexer.removeFromIndex(file.uri);
          }
          else failed++;
        }
        setVaulting(false);
        setVaultingTotal(0);
        setSelectMode(false); setSelectedUris(new Set()); setSelectedItemsMap(new Map());
        await loadDirectory(currentPath);
        if (clashed.length > 0 || failed > 0) {
          const parts = [tf.nMovedToVault(moved)];
          if (clashed.length > 0) {
            parts.push(tf.nAlreadyInVault(clashed.length, clashed.slice(0, 5).join(', '), Math.max(0, clashed.length - 5)));
          }
          if (failed > 0) parts.push(tf.nCouldNotMove(failed));
          Alert.alert(moved > 0 ? tc.partialSuccess : tf.nothingMoved, parts.join(' '));
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        } else {
          Alert.alert(tf.movedToVault, tf.nSecured(moved));
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }},
    ]);
  }
  
  async function handleMultiDelete() {
    const files = Array.from(selectedItemsMap.values());
    const fileCount = files.filter(f => !f.isDirectory).length;
    const folderCount = files.filter(f => f.isDirectory).length;
    const alertTitle = folderCount > 0 && fileCount === 0 ? tf.deleteFolders : tf.moveToTrash;
    const alertMsg = (() => {
      if (fileCount > 0 && folderCount === 0) {
        return tf.trashNFiles(fileCount);
      }
      if (folderCount > 0 && fileCount === 0) {
        return tf.deleteNFolders(folderCount);
      }
      return tf.trashAndDelete(fileCount, folderCount);
    })();
    Alert.alert(alertTitle, alertMsg, [
      { text: tc.cancel, style: 'cancel' },
      { text: folderCount > 0 && fileCount === 0 ? tc.delete : tf.moveToTrash, style: 'destructive', onPress: async () => {
        setDeleting(true);
        const fileItems = files.filter(f => !f.isDirectory);
        const folderItems = files.filter(f => f.isDirectory);
        setDeletingTotal(fileItems.length);
        setDeletingCount(0);

        for (const file of fileItems) {
          await moveToTrash(file.uri, file.name, false);
          removeFavourite(file.uri);
          DocIndexer.removeFromIndex(file.uri);
          setDeletingCount(prev => prev + 1);
        }
        const skippedFolders: string[] = [];
        for (const folder of folderItems) {
          try {
            const count = await countFolder(toPath(folder.uri));
            if (count > 0) {
              skippedFolders.push(folder.name);
              continue;
            }
            await deleteDirectory(toPath(folder.uri));
            // Folders bypass Trash entirely, so this entry is the only
            // record. The file loop above is already covered by moveToTrash.
            await recordActivity({
              action: 'deleted',
              name: folder.name,
              from: readableFolder(folder.uri),
              isFolder: true,
              source: 'Browse',
            });
          } catch {}
        }
        setDeleting(false);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setDeletingCount(0);
        setSelectMode(false); setSelectedUris(new Set()); setSelectedItemsMap(new Map());
        await loadDirectory(currentPath);
        if (skippedFolders.length > 0) {
          Alert.alert(
            tf.someFoldersSkipped,
            tf.foldersSkippedMsg(skippedFolders.length, skippedFolders[0])
          );
        }
      }},
    ]);
  }
  
  async function handleMultiInfo() {
    const files = Array.from(selectedItemsMap.values());
    const fileItems = files.filter(f => !f.isDirectory);
    const folderCount = files.length - fileItems.length;
    const title = tf.nItemsSelected(files.length);

    if (folderCount > 0) {
      // Selection includes folders — folders have no size in AskFiles (you size a
      // folder by going inside and selecting its contents), so don't report a total
      // that silently ignores them. Show the breakdown instead.
      const fileCount = fileItems.length;
      const parts: string[] = [];
      if (fileCount > 0) parts.push(tf.nFiles(fileCount));
      parts.push(tf.nFolders(folderCount));
      Alert.alert(title, parts.join(', '));
      return;
    }

    // All files — safe to sum and show a real total.
    const paths = fileItems.map(f => toPath(f.uri));
    const sizes = await statFiles(paths);
    const totalSize = sizes.reduce((sum, s) => sum + s, 0);
    Alert.alert(title, tf.totalSize(formatSize(totalSize)));
  }

  async function handleMultiRename(folderPath: string) {
    const files = Array.from(selectedItemsMap.values()).filter(f => !f.isDirectory);
    const baseName = multiRenameBase.trim();
    if (!baseName) return;
  
    setMultiRenamePickerVisible(false);
    setShowMultiRename(false);
    setMultiRenaming(true);
  
    try {
      const items = files.map((file, index) => {
        const ext = file.name.includes('.') ? '.' + file.name.split('.').pop()! : '';
        const newName = `${baseName}_${index + 1}${ext}`;
        const dst = `${folderPath.replace(/\/$/, '')}/${newName}`;
        return { src: toPath(file.uri), dst };
      });
  
      const results = await batchRename(items);
      const succeeded = results.filter(r => r.success).length;
      const failed = results.filter(r => !r.success).length;

      // results[i] pairs with items[i]. The native side may have used a
      // different name (name (1).jpg on a clash), so everything below uses
      // the name it reports, not the one asked for.
      const renames: { from: string; to: string }[] = [];
      const refs: { oldUri: string; newUri: string; newName: string }[] = [];
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (!r?.success) continue;
        renames.push({ from: r.src, to: r.dst });
        const finalName = r.dst.slice(r.dst.lastIndexOf('/') + 1);
        refs.push({ oldUri: files[i].uri, newUri: `file://${r.dst}`, newName: finalName });
        // Old and new path, so the gallery shows no ghost of the old name.
        scanFile(r.src).catch(() => {});
        scanFile(r.dst).catch(() => {});
      }
      // Favourites and tags follow the files, in one pass.
      await syncPathReferencesMany(refs);
      await logRenames(renames, folderPath, 'Browse');

      if (succeeded > 0) loadDirectory(currentPath);
  
      const sdVol = volumes.find(v => v.type === 'sdcard' && folderPath.includes(v.path));
      const friendlyPath = sdVol
        ? (folderPath.replace(`${sdVol.path}/`, '').replace(/\/$/, '') || sdVol.name)
        : (folderPath.replace('/storage/emulated/0/', '').replace(/\/$/, '') || tf.internalStorage);
      const msg = failed > 0
        ? tf.renamedWithFails(succeeded, failed, friendlyPath)
        : tf.renamedAs(succeeded, baseName, friendlyPath);
  
      Alert.alert(tf.renamed, msg);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSelectMode(false);
      setSelectedUris(new Set());
      setSelectedItemsMap(new Map());
    } catch {
      Alert.alert(tc.error, tf.couldNotRenameFiles);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setMultiRenaming(false);
      setMultiRenameBase('');
    }
  }

  async function handleCreateFolder() {
    const name = newItemName.trim();
    if (!name) return;
    const invalidChars = /[*\\:?"<>|]/;
    if (invalidChars.test(name)) {
      Alert.alert(tf.invalidName, tf.folderNameChars);
      return;
    }
    const path = toPath(currentPath) + name;
    setCreatingItem(true);
    try {
      await createDirectory(path);
      setShowNewFolder(false);
      setNewItemName('');
      delete dirCacheStore[currentPath];
      await loadDirectory(currentPath);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      if (e?.message?.includes('EXISTS')) {
        Alert.alert(tf.alreadyExists, tf.folderExistsHere(name));
      } else {
        Alert.alert(tc.error, tf.couldNotCreateFolder);
      }
    } finally {
      setCreatingItem(false);
    }
  }
  
  async function handleCreateTextFile() {
    let name = newItemName.trim();
    if (!name) return;
    const invalidChars = /[*\/\\:?"<>|]/;
    if (invalidChars.test(name)) {
      Alert.alert(tf.invalidName, tf.fileNameChars);
      return;
    }
    if (!name.toLowerCase().endsWith('.txt')) name = name + '.txt';
    setCreatingItem(true);
    try {
      if (editingFile) {
        // Save in place — overwrite existing file
        const path = toPath(editingFile.uri);
        await writeTextFile(path, textFileContent);
        await scanFile(path).catch(() => {});
        setShowNewTextFile(false);
        setNewItemName('');
        setTextFileContent('');
        setEditingFile(null);
        delete dirCacheStore[currentPath];
        await loadDirectory(currentPath);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        // Create new file
        const path = toPath(currentPath) + name;
        const exists = await RNFS.exists(path);
        if (exists) {
          Alert.alert(tf.alreadyExists, tf.fileExistsHere(name));
          setCreatingItem(false);
          return;
        }
        await writeTextFile(path, textFileContent);
        setShowNewTextFile(false);
        setNewItemName('');
        setTextFileContent('');
        delete dirCacheStore[currentPath];
        await loadDirectory(currentPath);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch {
      Alert.alert(tc.error, editingFile ? tf.couldNotSaveFile : tf.couldNotCreateFile);
    } finally {
      setCreatingItem(false);
    }
  }

  async function handleOpenTextEdit(item: FileItem) {
    closeSheet();
    try {
      const path = toPath(item.uri);
      const content = await RNFS.readFile(path, 'utf8');
      setTextFileContent(content);
      setNewItemName(item.name.replace(/\.txt$/i, ''));
      setEditingFile(item);
      setShowNewTextFile(true);
    } catch {
      Alert.alert(tc.error, tf.couldNotOpenForEdit);
    } finally {
    }
  }

  useSpeechRecognitionEvent('result', (e) => {
    if (!editorListening) return;
    const text = e.results?.[0]?.transcript ?? '';
    if (text) setTextFileContent(prev => prev ? prev + ' ' + text : text);
  });
  
  useSpeechRecognitionEvent('end', () => {
    if (editorListening) { setEditorListening(false); }
  });
  
  useSpeechRecognitionEvent('error', () => {
    if (editorListening) { setEditorListening(false); }
  });
  
  async function toggleEditorListening() {
    if (editorListening) {
      ExpoSpeechRecognitionModule.stop();
      setEditorListening(false);
      return;
    }
    const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!granted) {
      setEditorMicTooltip(true);
      setTimeout(() => setEditorMicTooltip(false), 2500);
      return;
    }
    setEditorListening(true);
    ExpoSpeechRecognitionModule.start({ lang: 'en-US', interimResults: false });
  }

  async function loadPickerDir(path: string) {
    setPickerLoading(true);
    try {
      const hidden = getShowHidden();
      const allItems = await readDirectory(toPath(path), hidden);
      const folders = allItems
        .filter(f => f.isDirectory && (hidden || !f.name.startsWith('.')))
        .sort((a, b) => nameCollator.compare(a.name, b.name));
      const files = allItems
        .filter(f => !f.isDirectory && (hidden || !f.name.startsWith('.')))
        .sort((a, b) => nameCollator.compare(a.name, b.name));
      setPickerItems(folders);
      setPickerFiles(files);
    } catch {}
    finally { setPickerLoading(false); }
  }

  function openPicker(mode: 'copy' | 'move') {
    pendingItem.current = selectedItem;
    pendingMultiItems.current = [];
    setPickerMode(mode);
    setPickerPath(ROOT_PATH);
    loadPickerDir(ROOT_PATH);
    setShowPicker(true);
    closeSheet();
  }

  async function handlePaste() {
    const item = pendingItem.current;
    if (!item) return;
    const destDir = pickerPath.endsWith('/') ? pickerPath : pickerPath + '/';
    const destUri = destDir + item.name;
    const src = toPath(item.uri);
    const dst = toPath(destUri);
    const exists = await RNFS.exists(dst);
    if (exists) {
      Alert.alert(tf.alreadyExists, tf.existsInFolder(item.name));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    setShowPicker(false);
    setPasting(true);
    setCopyProgress(0);
    const sub = addCopyProgressListener(({ percent }) => setCopyProgress(percent));
    try {
      if (pickerMode === 'copy') {
        if (item.isDirectory) {
          await copyFolderRecursive(toPath(item.uri), dst);
        } else {
          await copyFileStream(item.uri, dst);
        }
        await scanFile(dst).catch(() => {});
        await scanFile(dst).catch(() => {});
        Alert.alert(tf.success, tf.copiedOk(item.name));
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        if (item.isDirectory) {
          await moveFolderRecursive(src, dst);
        } else {
          await moveFileStream(src, dst);
          await syncPathReferences(item.uri, destUri, item.name);
        }
        await scanFile(dst).catch(() => {});
        await recordActivity({
          action: 'moved',
          name: item.name,
          from: readableFolder(item.uri),
          to: readableFolder(dst),
          isFolder: item.isDirectory,
          source: 'Browse',
        });
        const destFolder = pickerPath.endsWith('/') ? pickerPath : pickerPath + '/';
        const isInternalRoot = destFolder === ROOT_PATH;
        const sdVolume = volumes.find(v => v.type === 'sdcard' && destFolder.includes(v.path));
        const isSdRoot = sdVolume && destFolder === `file://${sdVolume.path}/`;
        const destName = (() => { try { return decodeURIComponent(destFolder.replace(/\/$/, '').split('/').pop() ?? 'Folder'); } catch { return destFolder.replace(/\/$/, '').split('/').pop() ?? 'Folder'; } })();

        setCurrentPath(destFolder);
        if (isInternalRoot) {
          setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }]);
        } else if (isSdRoot) {
          setBreadcrumbs([{ name: sdVolume.name, path: destFolder }]);
        } else if (sdVolume) {
          const sdRootPath = `file://${sdVolume.path}/`;
          setBreadcrumbs([{ name: sdVolume.name, path: sdRootPath }, { name: destName, path: destFolder }]);
        } else {
          setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }, { name: destName, path: destFolder }]);
        }
        await loadDirectory(destFolder);
        Alert.alert(tf.success, tf.movedOk(item.name));
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch {
      Alert.alert(tc.error, tf.couldNotCopyOrMoveFile(pickerMode === 'copy'));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      sub.remove();
      setCopyProgress(null);
      setPasting(false);
    }
  }

  async function handleRename() {
    if (!selectedItem || !renameValue.trim() || renaming) return;
    setRenaming(true);
    const uri = selectedItem.uri.endsWith('/') ? selectedItem.uri.slice(0, -1) : selectedItem.uri;
    const parentPath = uri.substring(0, uri.lastIndexOf('/') + 1);
    // No extension typed: the file keeps its own (modules/fileNames).
    const newName = withKeptExtension(renameValue, selectedItem.name, !!selectedItem.isDirectory);
    const newUri = parentPath + newName;
    const oldUri = selectedItem.uri;
    try {
      const invalidChars = /[*\/\\:?"<>|]/;
      if (invalidChars.test(newName)) {
        Alert.alert(tf.invalidName, tf.fileNameChars);
        return;
      }
      if (newName === selectedItem.name) {
        closeSheet();
        return;
      }
      // A change of capitals only is this same file, not a clash.
      if (!isCaseOnlyChange(selectedItem.name, newName) && await RNFS.exists(toPath(newUri))) {
        Alert.alert(tf.nameTaken, tf.fileNamedExistsFolder(newName));
        return;
      }
      await renamePath(toPath(oldUri), toPath(newUri));
      await syncPathReferences(oldUri, newUri, newName);
      await recordActivity({
        action: 'renamed',
        name: oldUri.slice(oldUri.lastIndexOf('/') + 1),
        newName,
        to: readableFolder(newUri),
        source: 'Browse',
      });
      // Register the new path, then clear the old one — scanning a path that
      // no longer exists makes MediaStore drop the stale row.
      await scanFile(toPath(newUri)).catch(() => {});
      await scanFile(toPath(oldUri)).catch(() => {});
      closeSheet();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await loadDirectory(currentPath);
    } catch (e: any) {
      Alert.alert(
        tf.renameFailed,
        tf.couldNotRenameAccess,
        [
          { text: tc.cancel, style: 'cancel' },
          { text: tf.openSettings, onPress: requestManagePermission },
        ]
      );
    } finally {
      setRenaming(false);
    }
  }

  function handleMultiCopy() {
    pendingMultiItems.current = Array.from(selectedItemsMap.values());
    setMultiPasteMode('copy');
    setPickerPath(ROOT_PATH);
    loadPickerDir(ROOT_PATH);
    setShowPicker(true);
  }

  function handleMultiMove() {
    pendingMultiItems.current = Array.from(selectedItemsMap.values());
    setMultiPasteMode('move');
    setPickerPath(ROOT_PATH);
    loadPickerDir(ROOT_PATH);
    setShowPicker(true);
  }

  async function handleMultiPaste() {
    const files = pendingMultiItems.current;
    if (!files.length) return;
    setShowPicker(false);

    const destDir = pickerPath.endsWith('/') ? pickerPath : pickerPath + '/';

    const dstPaths = files.map(f => toPath(destDir + f.name));
    const existingPaths = await checkDuplicates(dstPaths);
    const existingSet = new Set(existingPaths);
    const duplicates = files
      .filter(f => existingSet.has(toPath(destDir + f.name)))
      .map(f => f.name);

    if (duplicates.length > 0) {
      const dupeList = duplicates.slice(0, 3).join(', ') +
        (duplicates.length > 3 ? ` and ${duplicates.length - 3} more` : '');
      const action = await new Promise<'skip' | 'replace' | 'cancel'>((resolve) => {
        Alert.alert(
          duplicates.length === 1 ? tf.alreadyExists : tf.alreadyExistPlural,
          tf.dupesExistMsg(duplicates.slice(0, 3).join(', '), Math.max(0, duplicates.length - 3), duplicates.length),
          [
            { text: tf.skipExisting, onPress: () => resolve('skip') },
            { text: tf.replace, style: 'destructive', onPress: () => resolve('replace') },
            { text: tc.cancel, style: 'cancel', onPress: () => resolve('cancel') },
          ]
        );
      });
      if (action === 'cancel') return;
      dupeAction.current = action;
    } else {
      dupeAction.current = 'skip';
    }

    const claimed = new Set<string>();
    const nextIndex = new Map<string, number>();
    if (dupeAction.current !== 'replace') {
      // Lower-cased: shared storage treats IMG.jpg and img.jpg as one name.
      existingPaths.forEach(p => claimed.add(p.substring(p.lastIndexOf('/') + 1).toLowerCase()));
    }
    const finalNames = new Map<string, string>();
    for (const f of files) {
      const skipThis = existingSet.has(toPath(destDir + f.name)) && dupeAction.current === 'skip';
      if (skipThis) continue;
      if (dupeAction.current === 'replace' && existingSet.has(toPath(destDir + f.name))) {
        finalNames.set(f.uri, f.name);
        claimed.add(f.name.toLowerCase());
      } else {
        finalNames.set(f.uri, uniqueName(f.name, claimed, nextIndex));
      }
    }

    const actualTotal = finalNames.size;

    if (actualTotal === 0) {
      Alert.alert(tf.nothingToDo, tf.allSkipped);
      return;
    }

    setMultiPasting(true);
    let copiedCount = 0;
    const sub = addCopyProgressListener(() => {});
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const finalName = finalNames.get(file.uri);
        if (!finalName) continue;                    // skipped
        const dst = toPath(destDir + finalName);
        const src = toPath(file.uri);

        if (i % 10 === 0 || i === files.length - 1) {
          setMultiPasteProgress({ current: copiedCount + 1, total: actualTotal, name: finalName });
        }

        if (multiPasteMode === 'copy') {
          if (file.isDirectory) {
            await copyFolderRecursive(toPath(file.uri), dst);
          } else {
            await copyFileStream(file.uri, dst);
          }
          await scanFile(dst).catch(() => {});
        } else {
          if (file.isDirectory) {
            await moveFolderRecursive(src, dst);
          } else {
            // Only a file the user chose to Replace may overwrite; every
            // other move is refused natively if its name is taken.
            const replacing = dupeAction.current === 'replace' && existingSet.has(dst);
            await moveFileStream(src, dst, replacing);
            await syncPathReferences(file.uri, destDir + finalName, finalName);
          }
          await scanFile(dst).catch(() => {});
          // Moves only -- a copy leaves the original in place. One entry
          // per folder, not per file inside it.
          await recordActivity({
            action: 'moved',
            name: finalName,
            from: readableFolder(file.uri),
            to: readableFolder(dst),
            isFolder: file.isDirectory,
            source: 'Browse',
          });
        }
        copiedCount++;
      }

      if (multiPasteMode === 'move') {
        const destFolder = pickerPath.endsWith('/') ? pickerPath : pickerPath + '/';
        const isInternalRoot = destFolder === ROOT_PATH;
        const sdVolume = volumes.find(v => v.type === 'sdcard' && destFolder.includes(v.path));
        const isSdRoot = sdVolume && destFolder === `file://${sdVolume.path}/`;
        const destName = (() => { try { return decodeURIComponent(destFolder.replace(/\/$/, '').split('/').pop() ?? 'Folder'); } catch { return destFolder.replace(/\/$/, '').split('/').pop() ?? 'Folder'; } })();
      
        setCurrentPath(destFolder);
        if (isInternalRoot) {
          setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }]);
        } else if (isSdRoot) {
          setBreadcrumbs([{ name: sdVolume.name, path: destFolder }]);
        } else if (sdVolume) {
          const sdRootPath = `file://${sdVolume.path}/`;
          setBreadcrumbs([{ name: sdVolume.name, path: sdRootPath }, { name: destName, path: destFolder }]);
        } else {
          setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }, { name: destName, path: destFolder }]);
        }
        await loadDirectory(destFolder);
      }
      setSelectMode(false);
      setSelectedUris(new Set());
      setSelectedItemsMap(new Map());
      const itemWord = (n: number) => `${n} item${n !== 1 ? 's' : ''}`;
      Alert.alert(
        tf.success,
        copiedCount < actualTotal
          ? tf.multiDoneMsg(copiedCount, multiPasteMode === 'copy', actualTotal - copiedCount)
          : tf.multiDoneMsg(copiedCount, multiPasteMode === 'copy', 0)
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert(tc.error, tf.couldNotCopyOrMoveFiles(multiPasteMode === 'copy'));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      sub.remove();
      setMultiPasting(false);
      setMultiPasteProgress(null);
      pendingMultiItems.current = [];
    }
  }

  const sortedItems = useMemo(() => items.slice().sort((a, b) => {
    switch (sortKey) {
      case 'name_asc': return nameCollator.compare(a.name, b.name);
      case 'name_desc': return nameCollator.compare(b.name, a.name);
      case 'size_desc': return (b.size ?? 0) - (a.size ?? 0);
      case 'size_asc': return (a.size ?? 0) - (b.size ?? 0);
      case 'date_desc': return (b.date ?? 0) - (a.date ?? 0);
      case 'date_asc': return (a.date ?? 0) - (b.date ?? 0);
      default: return nameCollator.compare(a.name, b.name);
    }
  }), [items, sortKey]);

  const displayItems = useMemo(() =>
    searchActive && searchQuery.length > 0
      ? sortedItems.filter(item => item.name.toLowerCase().includes(searchQuery.toLowerCase()))
      : sortedItems,
    [sortedItems, searchActive, searchQuery]
  );

  const shownCount = dragCount || selectedUris.size;

  const fileTagsForNative = useMemo(() => {
    // Build an id → tag lookup once, so we don't scan the tags array per id.
    const tagById = new Map(tags.map(t => [t.id, t]));
    const out: Record<string, { name: string; color: string }[]> = {};
    for (const uri in fileTagsMap) {
      const chips = (fileTagsMap[uri] ?? [])
        .map(id => tagById.get(id))
        .filter((t): t is NonNullable<typeof t> => !!t)
        .map(t => ({ name: t.name, color: t.color, icon: t.icon }));
      if (chips.length) out[uri] = chips;
    }
    return out;
  }, [fileTagsMap, tags]);

  return (
    <SafeAreaView edges={['left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      {/* key: rebuilt when the language changes. Tab screens stay mounted, and Android
          kept the old text sizes, so icons sat out of line until the screen was reopened. */}
      <View key={`header-${lang}`} style={[styles.header, { backgroundColor: colors.background }]}>
        <View style={styles.headerRow}>
        {breadcrumbs.length > 1 ? (
            <TouchableOpacity onPress={() => navigateToBreadcrumb(breadcrumbs.length - 2)} style={styles.backBtn}>
              <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          ) : currentPath !== ROOT_PATH ? (
            <TouchableOpacity onPress={() => {
              setCurrentPath(ROOT_PATH);
              setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }]);
            }} style={styles.backBtn}>
              <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => router.push('/(tabs)')} style={styles.backBtn}>
              <Ionicons name="home-outline" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          )}
          <Text style={[styles.title, { color: colors.textPrimary }, arSpacing()]} numberOfLines={1}>
            {(() => { const b = breadcrumbs[breadcrumbs.length - 1]; return !b ? tf.browse : b.path === ROOT_PATH ? tf.storage : b.name; })()}
          </Text>
          <View style={{ flexDirection: 'row' }}>
          <TouchableOpacity
              style={[styles.backBtn, { flexDirection: 'row', alignItems: 'center', width: 'auto', paddingHorizontal: 8 }]}
              onPress={() => { 
                if (selectMode) {
                  setSelectMode(false);
                  setSelectedUris(new Set());
                  setSelectedItemsMap(new Map());
                } else {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  setSelectMode(true);
                  setSelectedUris(new Set());
                  setSelectedItemsMap(new Map());
                }
              }}
              disabled={multiPasting || deleting}
            >
              <Ionicons name={selectMode ? 'close-circle' : 'checkmark-circle-outline'} size={22} color={selectMode ? colors.blue : colors.textSecondary} />
            </TouchableOpacity>
            <JarvisOrganiseButton
              currentPath={currentPath}
              items={items}
              disabled={multiPasting || deleting || zipping || creatingPdf || extractingPdf || mergingPdf || extractingText}
              onComplete={async () => {
                delete dirCacheStore[currentPath];
                await loadDirectory(currentPath);
              }}
            />
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => { setSearchActive(true); setTimeout(() => searchRef.current?.focus(), 100); }}
            >
              <Ionicons name="search-outline" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
            {SCREEN_WIDTH > SCREEN_HEIGHT && (
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => router.push('/dual-pane')}
              >
                <Ionicons name="browsers-outline" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => setShowSortSheet(true)}
            >
              <Ionicons name="swap-vertical-outline" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>
        {searchActive && (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, backgroundColor: colors.surface, borderRadius: 10, paddingHorizontal: 12 }}>
            <Ionicons name="search-outline" size={16} color={colors.textMuted} style={{ marginRight: 8 }} />
            <TextInput
              ref={searchRef}
              style={{ flex: 1, fontSize: 14, color: colors.textPrimary, paddingVertical: 10 }}
              placeholder={tf.searchFolderPh}
              placeholderTextColor={colors.textMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCapitalize="none"
              returnKeyType="search"
            />
            <TouchableOpacity onPress={() => { setSearchActive(false); setSearchQuery(''); }}>
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        )}
        {selectMode && (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 8, gap: 8 }}>
            <TouchableOpacity onPress={() => { setSelectMode(false); setSelectedUris(new Set()); setSelectedItemsMap(new Map()); }} style={{ paddingVertical: 6, paddingHorizontal: 12, backgroundColor: colors.surface, borderRadius: 8 }} disabled={multiPasting || deleting}>
              <Text style={{ fontSize: 13, color: (multiPasting || deleting) ? colors.textDisabled : colors.textSecondary }}>{tc.cancel}</Text>
            </TouchableOpacity>
              <Text style={{ flex: 1, fontSize: 13, color: colors.textMuted }}>{tf.nItemsSelected(shownCount)}</Text>
            <TouchableOpacity
              onPress={() => {
                const allFiles = items;
                const newSet = new Set(allFiles.map(f => f.uri));
                const newMap = new Map(allFiles.map(f => [f.uri, f]));
                setSelectedUris(newSet);
                setSelectedItemsMap(newMap);
              }}
              style={{ paddingVertical: 6, paddingHorizontal: 12, backgroundColor: colors.surface, borderRadius: 8 }}
              disabled={multiPasting || deleting}
            >
              <Text style={{ fontSize: 13, color: (multiPasting || deleting) ? colors.textDisabled : colors.blue }}>{tf.selectAll}</Text>
            </TouchableOpacity>
          </View>
        )}
        <View style={styles.pathRow}>
          {breadcrumbs.map((crumb, index) => (
            <TouchableOpacity
              key={index}
              onPress={() => index < breadcrumbs.length - 1 ? navigateToBreadcrumb(index) : undefined}
              activeOpacity={index < breadcrumbs.length - 1 ? 0.6 : 1}
              disabled={index === breadcrumbs.length - 1}
            >
              <Text style={[
                styles.pathSegment,
                { color: colors.textMuted },
                index === breadcrumbs.length - 1 && styles.pathSegmentActive,
              ]}>
                {index > 0 ? '/' : ''}{crumb.path === ROOT_PATH ? tf.storage : crumb.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        {volumes.length > 1 && (currentPath === ROOT_PATH || volumes.some(v => currentPath === `file://${v.path}/`)) && (
          <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
            {volumes.map(vol => (
              <TouchableOpacity
                key={vol.path}
                style={{
                  flexDirection: 'row', alignItems: 'center', gap: 6,
                  paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
                  backgroundColor: currentPath.includes(vol.path) ? colors.blue : colors.surface
                }}
                onPress={() => {
                  const newPath = `file://${vol.path}/`;
                  setCurrentPath(newPath);
                  setBreadcrumbs([{ name: vol.name, path: newPath }]);
                }}
              >
                <Ionicons
                  name={vol.type === 'sdcard' ? 'card-outline' : 'phone-portrait-outline'}
                  size={14}
                  color={currentPath.includes(vol.path) ? '#fff' : colors.textSecondary}
                />
                <Text style={{ fontSize: 12, fontWeight: '500', color: currentPath.includes(vol.path) ? '#fff' : colors.textSecondary }}>
                  {vol.name}
                </Text>
                </TouchableOpacity>
            ))}
          </View>
        )}
        {bookmarks.length > 0 && (currentPath === ROOT_PATH || volumes.some(v => currentPath === `file://${v.path}/`)) && (
          <View style={{ paddingBottom: 8 }}>
            <Text style={{ fontSize: 11, fontWeight: '500', letterSpacing: 0.5, paddingHorizontal: 16, paddingBottom: 6, textTransform: 'uppercase', color: colors.textMuted }}>{tf.bookmarks}</Text>
            <FlatList
              horizontal
              data={bookmarks}
              keyExtractor={b => b.path}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
              renderItem={({ item: bm }) => (
                <TouchableOpacity
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: colors.surface }}
                  onPress={async () => {
                    const folderPath = toPath(bm.path);
                    const exists = await RNFS.exists(folderPath);
                    if (exists) {
                      setCurrentPath(bm.path);
                      setBreadcrumbs([{ name: 'Storage', path: ROOT_PATH }, { name: bm.name, path: bm.path }]);
                      setSearchQuery('');
                      setSearchActive(false);
                    } else {
                      Alert.alert(
                        tf.folderNotFound,
                        tf.bookmarkGoneMsg(bm.name),
                        [
                          { text: tc.cancel, style: 'cancel' },
                          { text: tf.removeBookmark, style: 'destructive', onPress: () => removeBookmark(bm.path) },
                        ]
                      );
                    }
                  }}
                >
                  <Ionicons name="bookmark" size={13} color={colors.blue} />
                  <Text style={{ fontSize: 12, fontWeight: '500', color: colors.textSecondary }} numberOfLines={1}>{bm.name}</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        )}
      </View>

      {zipping && (
        <View style={[styles.busyBanner, { backgroundColor: colors.busyBg }]}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={[styles.busyText, { color: colors.blue }]}>{tf.processing}</Text>
        </View>
      )}

        {pasting && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
            <ActivityIndicator size="small" color={colors.blue} />
            <Text style={{ fontSize: 13, color: colors.textSecondary }}>
              {pickerMode === 'copy' ? tf.copying : tf.moving} {pendingItem.current?.name}
              {copyProgress !== null && copyProgress > 0 ? ` ${copyProgress}%` : '...'}
            </Text>
          </View>
        )}
      {vaulting && (
        <View style={[styles.busyBanner, { backgroundColor: colors.busyBg }]}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={[styles.busyText, { color: colors.blue }]}>{tf.movingNToVault(vaultingTotal)}</Text>
        </View>
      )}
      {deleting && (
          <View style={[styles.busyBanner, { backgroundColor: colors.surface }]}>
            <ActivityIndicator size="small" color={colors.deleteRed} />
            <Text style={[styles.busyText, { color: colors.textSecondary }]}>
            {deletingFolder
              ? tf.deletingFolder
              : deletingTotal > 1
              ? tf.movingToTrash(deletingCount, deletingTotal)
              : tf.movingNToTrash(deletingCount)}
            </Text>
          </View>
        )}
        {multiRenaming && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={{ fontSize: 13, color: colors.textSecondary }}>{tf.renamingFiles}</Text>
        </View>
      )}
      {multiPasting && multiPasteProgress && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={{ fontSize: 13, color: colors.textSecondary }}>
            {tf.copyProgress(multiPasteMode === 'copy', multiPasteProgress.current, multiPasteProgress.total, multiPasteProgress.name)}
          </Text>
        </View>
      )}
      {creatingPdf && pdfProgress && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={{ fontSize: 13, color: colors.textSecondary }}>{tf.creatingPdfProgress(pdfProgress.current, pdfProgress.total)}</Text>
        </View>
      )}
      {extractingPdf && pdfProgress && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={{ fontSize: 13, color: colors.textSecondary }}>{tf.extractingPageProgress(pdfProgress.current, pdfProgress.total)}</Text>
        </View>
      )}
      {mergingPdf && pdfProgress && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={{ fontSize: 13, color: colors.textSecondary }}>{tf.mergingPdfProgress(pdfProgress.current, pdfProgress.total)}</Text>
        </View>
      )}
      {extractingText && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
          <ActivityIndicator size="small" color={colors.blue} />
          <Text style={{ fontSize: 13, color: colors.textSecondary }}>{tf.readingText}</Text>
        </View>
      )}
      <View style={{ flex: 1 }}>
      <BrowseListView
          strings={listStrings(lang)}
          loading={loading}
          favouriteUris={favUriList}
          fileTags={fileTagsForNative}
          style={{ flex: 1 }}
          items={displayItems}
          folderCounts={folderCounts}
          selectedUris={Array.from(selectedUris)}
          bookmarkedUris={bookmarks.map(b => b.path)}
          selectMode={selectMode}
          showFastScroll={sortKey === 'name_asc' || sortKey === 'name_desc'}
          sectionMode={
            sortKey === 'name_asc' || sortKey === 'name_desc' ? 'alpha' :
            sortKey === 'date_asc' || sortKey === 'date_desc' ? 'date' :
            'none'
          }
          onDragSelectEnd={(e: { nativeEvent: { uris: string[] } }) => {
            const byUri = new Map(displayItems.map(i => [i.uri, i]));
            const newSet = new Set(selectedUris);
            const newMap = new Map(selectedItemsMap);
            e.nativeEvent.uris.forEach(uri => {
                newSet.add(uri);
                const item = byUri.get(uri);
                if (item) newMap.set(uri, item);
            });
            setSelectedUris(newSet);
            setSelectedItemsMap(newMap);
            setDragCount(0);
        }}
        onDragSelectProgress={(e: { nativeEvent: { count: number } }) => {
          setDragCount(e.nativeEvent.count);
        }}
          openingUri={openingUri ?? ''}
          movingUri={movingUri ?? ''}
          colors={{
            textPrimary: colors.textPrimary,
            textMuted: colors.textMuted,
            border: colors.border,
            blue: colors.blue,
            blueTint: colors.blueTint,
            yellow: colors.yellow,
            surface: colors.surface,
            deleteRed: colors.deleteRed,
          }}
          onItemSwipeDelete={(e: { nativeEvent: { uri: string; name: string; isDirectory: boolean } }) => {
            const item = displayItems.find(i => i.uri === e.nativeEvent.uri)
                ?? { uri: e.nativeEvent.uri, name: e.nativeEvent.name, isDirectory: e.nativeEvent.isDirectory, size: 0, date: 0 };
            handleDelete(item);
        }}
          onItemSwipeBookmark={(e: { nativeEvent: { uri: string; name: string } }) => {
            if (isBookmarkedSync(e.nativeEvent.uri)) removeBookmark(e.nativeEvent.uri);
            else addBookmark({ name: e.nativeEvent.name, path: e.nativeEvent.uri });
        }}
          onItemTap={(e: { nativeEvent: { uri: string; name: string; isDirectory: boolean } }) => {
            const item = { uri: e.nativeEvent.uri, name: e.nativeEvent.name, isDirectory: e.nativeEvent.isDirectory, size: 0, date: 0 };
            if (multiPasting || deleting) return;
            if (selectMode) {
              const existing = displayItems.find(i => i.uri === e.nativeEvent.uri);
              const fullItem = existing ?? item;
              const newSet = new Set(selectedUris);
              const newMap = new Map(selectedItemsMap);
              if (newSet.has(item.uri)) { newSet.delete(item.uri); newMap.delete(item.uri); }
              else { newSet.add(item.uri); newMap.set(item.uri, fullItem); }
              setSelectedUris(newSet);
              setSelectedItemsMap(newMap);
            } else {
              navigateTo(item);
            }
          }}
          onItemLongPress={(e: { nativeEvent: { uri: string; name: string; isDirectory: boolean } }) => {
            const item = displayItems.find(i => i.uri === e.nativeEvent.uri) 
              ?? { uri: e.nativeEvent.uri, name: e.nativeEvent.name, isDirectory: e.nativeEvent.isDirectory, size: 0, date: 0 };
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            openSheet(item);
          }}
          onItemDotsPress={(e: { nativeEvent: { uri: string; name: string; isDirectory: boolean } }) => {
            const item = displayItems.find(i => i.uri === e.nativeEvent.uri)
              ?? { uri: e.nativeEvent.uri, name: e.nativeEvent.name, isDirectory: e.nativeEvent.isDirectory, size: 0, date: 0 };
            openSheet(item);
          }}
          onBookmarkPress={(e: { nativeEvent: { uri: string; name: string } }) => {
            if (isBookmarkedSync(e.nativeEvent.uri)) removeBookmark(e.nativeEvent.uri);
            else addBookmark({ name: e.nativeEvent.name, path: e.nativeEvent.uri });
          }}
          />
          {loading && (
            <View style={{
              ...StyleSheet.absoluteFillObject,
              backgroundColor: colors.background + 'B3',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <ActivityIndicator size="large" color={colors.blue} />
            </View>
          )}
        </View>

      <Modal visible={showSheet} transparent animationType="none" onRequestClose={closeSheet}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={SCREEN_WIDTH < SCREEN_HEIGHT ? 'height' : undefined}>
          <Pressable style={styles.overlay} onPress={closeSheet}>
          <Animated.View
              style={SCREEN_WIDTH > SCREEN_HEIGHT
                ? [styles.sheetLandscape, { backgroundColor: colors.card, maxHeight: SCREEN_HEIGHT * 0.9 }]
                : [styles.sheet, { backgroundColor: colors.card, transform: [{ translateY: sheetAnim }], paddingBottom: insets.bottom + 16, paddingLeft: insets.left + 16, paddingRight: insets.right + 16, maxHeight: SCREEN_HEIGHT * 0.75 }]
              }
              {...(SCREEN_WIDTH > SCREEN_HEIGHT ? {} : panResponder.panHandlers)}
            >
              {SCREEN_WIDTH > SCREEN_HEIGHT
                ? <TouchableOpacity onPress={closeSheet} style={{ alignSelf: 'flex-end', padding: 4 }}><Ionicons name="close" size={20} color={colors.textMuted} /></TouchableOpacity>
                : <View style={[styles.sheetHandle, { backgroundColor: colors.textDisabled }]} />
              }
              <ScrollView showsVerticalScrollIndicator={true} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
              <Pressable>
                <View style={styles.sheetHeader}>
                <View style={[styles.sheetIcon, { backgroundColor: (selectedItem?.isDirectory ? colors.yellow : getFileColor(selectedItem?.name ?? '')) + '22' }]}>
                    {selectedItem?.isDirectory ? (
                      <Ionicons name="folder" size={22} color={colors.yellow} />
                    ) : isImageFile(selectedItem?.name ?? '') ? (
                      <Image source={{ uri: selectedItem?.uri }} style={styles.sheetThumb} resizeMode="cover" />
                    ) : isVideoFile(selectedItem?.name ?? '') ? (
                      <VideoThumb uri={selectedItem?.uri ?? ''} style={styles.sheetThumb} />
                    ) : (
                      <Ionicons name={getFileIcon(selectedItem?.name ?? '') as any} size={22} color={getFileColor(selectedItem?.name ?? '')} />
                    )}
                  </View>
                  <View style={styles.sheetFileInfo}>
                    <Text style={[styles.sheetFileName, { color: colors.textPrimary }]} numberOfLines={2}>{selectedItem?.name}</Text>
                    {fileSize && <Text style={[styles.sheetFileMeta, { color: colors.textMuted }]}>{fileSize}</Text>}
                    {selectedItem?.isDirectory && <Text style={[styles.sheetFileMeta, { color: colors.textMuted }]}>{tf.folder}</Text>}
                  </View>
                </View>

                <View style={[styles.sheetDivider, { backgroundColor: colors.border }]} />
                {txtPreview && (selectedItem?.name.toLowerCase().endsWith('.txt') || selectedItem?.name.toLowerCase().endsWith('.pdf') || selectedItem?.name.toLowerCase().endsWith('.docx')) && (
                  <View style={[styles.txtPreviewCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Text style={[styles.txtPreviewText, { color: colors.textSecondary }]} numberOfLines={3}>
                      {txtPreview}
                    </Text>
                  </View>
                )}

                {showRename ? (
                  <View style={styles.renameWrap}>
                    <TextInput
                      style={[styles.renameInput, { backgroundColor: colors.surface, color: colors.textPrimary }]}
                      value={renameValue}
                      onChangeText={setRenameValue}
                      autoFocus
                      selectTextOnFocus
                      placeholder={tf.newNamePh}
                      placeholderTextColor={colors.textMuted}
                      returnKeyType="done"
                      onSubmitEditing={handleRename}
                    />
                    <View style={styles.renameActions}>
                      <TouchableOpacity style={[styles.renameCancelBtn, { backgroundColor: colors.surface }]} onPress={() => { setShowRename(false); setRenameValue(''); }}>
                        <Text style={[styles.renameCancelText, { color: colors.textSecondary }]}>{tc.cancel}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.renameConfirmBtn, renaming && { opacity: 0.6 }]} onPress={handleRename} disabled={renaming}>
                        {renaming
                          ? <ActivityIndicator size="small" color="#fff" />
                          : <Text style={styles.renameConfirmText}>{tf.rename}</Text>
                        }
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <>
                    {!selectedItem?.isDirectory && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleShare}>
                        <Ionicons name="share-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tc.share}</Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleShareViaQr}>
                        <Ionicons name="qr-code-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.shareViaQr}</Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && isImageFile(selectedItem?.name ?? '') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleCopyImage}>
                        <Ionicons name="copy-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.copyImage}</Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && isImageFile(selectedItem?.name ?? '') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={() => {
                        if (!selectedItem) return;
                        const u = selectedItem.uri, n = selectedItem.name;
                        closeSheet();
                        router.push({ pathname: '/image-editor', params: { uri: u, name: n } });
                      }}>
                        <Ionicons name="create-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.editImage}</Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && (isImageFile(selectedItem?.name ?? '') || (selectedItem?.name.toLowerCase().endsWith('.pdf'))) && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handlePrint}>
                        <Ionicons name="print-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.print}</Text>
                      </TouchableOpacity>
                    )}
                    {isVideoFile(selectedItem?.name ?? '') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleVideoSummary}>
                        <Ionicons name="film-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.videoSummary}</Text>
                      </TouchableOpacity>
                    )}
                    {isImageFile(selectedItem?.name ?? '') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleExtractText}>
                        <Ionicons name="text-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.extractText}</Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && selectedItem?.name.toLowerCase().endsWith('.pdf') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleExtractPdf}>
                        <Ionicons name="document-outline" size={20} color={colors.green} />
                        <Text style={[styles.sheetActionText, { color: colors.green }]}>{tf.extractPages}</Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && (
                      <TouchableOpacity style={styles.sheetAction} onPress={isPro ? handleMoveToVault :
                        () => Alert.alert(tc.proFeature, tf.proVaultMsg, [
                          { text: tf.notNow, style: 'cancel' },
                          { text: tf.upgrade, onPress: () => router.push('/(tabs)/cloud') },
                        ])}>
                        <Ionicons name="shield-checkmark-outline" size={20} color={isPro ? colors.blue : colors.textMuted} />
                        <Text style={[styles.sheetActionText, { color: isPro ? colors.blue : colors.textMuted }]}>
                          {tf.moveToVault}{!isPro ? '  🔒' : ''}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && (
                      <TouchableOpacity style={styles.sheetAction} onPress={() => {
                        pendingItem.current = selectedItem;
                        closeSheet();
                        setTimeout(() => setShowTagPicker(true), 300);
                      }}>
                        <Ionicons name="pricetag-outline" size={20} color={colors.purple} />
                        <Text style={[styles.sheetActionText, { color: colors.purple }]}>
                          {selectedTagCount > 0 ? tf.tagsCount(selectedTagCount) : tf.addTag}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {!selectedItem?.isDirectory && !selectedItem?.name.toLowerCase().endsWith('.zip') && !selectedItem?.name.toLowerCase().endsWith('.7z') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleToggleFavourite}>
                        <Ionicons name={isFav ? 'heart' : 'heart-outline'} size={20} color={isFav ? colors.deleteRed : colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: isFav ? colors.deleteRed : colors.textPrimary }]}>{isFav ? tf.removeFromFavourites : tf.addToFavourites}</Text>
                      </TouchableOpacity>
                    )}
                    {selectedItem?.isDirectory && (
                      <TouchableOpacity style={styles.sheetAction} onPress={handleToggleBookmark}>
                        <Ionicons name={isBkmk ? 'bookmark' : 'bookmark-outline'} size={20} color={isBkmk ? colors.blue : colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: isBkmk ? colors.blue : colors.textPrimary }]}>{isBkmk ? tf.removeBookmark : tf.bookmarkFolder}</Text>
                      </TouchableOpacity>
                    )}
                    {selectedItem?.isDirectory && (() => {
                    const path = toPath(selectedItem.uri).replace(/\/$/, '');
                    const isPinned = (() => {
                      try { return JSON.parse(getPinnedFolders()).some((f: any) => f.path === path); }
                      catch { return false; }
                    })();
                    return (
                      <TouchableOpacity
                        style={styles.sheetAction}
                        onPress={() => {
                          try {
                            const existing: { path: string; name: string }[] = JSON.parse(getPinnedFolders());
                            if (isPinned) {
                              const updated = existing.filter(f => f.path !== path);
                              setPinnedFolders(JSON.stringify(updated));
                              closeSheet();
                              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                            } else {
                              const updated = [...existing, { path, name: selectedItem.name }];
                              setPinnedFolders(JSON.stringify(updated));
                              closeSheet();
                              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                            }
                          } catch {
                            Alert.alert(tc.error, tf.couldNotUpdatePins);
                          }
                        }}
                      >
                        <Ionicons name="pin" size={20} color={isPinned ? colors.blue : colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: isPinned ? colors.blue : colors.textPrimary }]}>
                          {isPinned ? tf.unpinFromHome : tf.pinToHome}
                        </Text>
                      </TouchableOpacity>
                    );
                  })()}
                    <TouchableOpacity
                      style={styles.sheetAction}
                      onPress={async () => {
                        if (!selectedItem) return;
                        closeSheet();
                        const lines: { label: string; value: string }[] = [];
                        if (fileSize) lines.push({ label: tc.size, value: fileSize });
                        lines.push({ label: tc.type, value: selectedItem.isDirectory ? tf.folder : tc.typeFile(selectedItem.name.split('.').pop()?.toUpperCase() ?? '?') });
                        lines.push({ label: tf.location, value: getFriendlyPath(selectedItem.uri, volumes) });
                        const stats = getStats(selectedItem.uri);
                          if (stats && stats.count > 0) {
                            lines.push({ label: tf.timesOpened, value: `${stats.count}` });
                            lines.push({ label: tf.lastOpened, value: formatDate(stats.lastOpened) });
                          }
                          let exif: { label: string; value: string }[] = [];
                          if (!selectedItem.isDirectory && (isImageFile(selectedItem.name) || isVideoFile(selectedItem.name))) {
                            try {
                              const info = await getMediaInfo(toPath(selectedItem.uri));
                              if (info.width && info.height) lines.push({ label: tc.resolution, value: `${info.width}×${info.height}` });
                              if (info.duration) lines.push({ label: tc.duration, value: info.duration });
                              exif = exifLines(info);
                            } catch {}
                          }
                          try {
                            const stat = await RNFS.stat(toPath(selectedItem.uri));
                            if (stat.mtime) lines.push({ label: tc.modified, value: formatDate(new Date(stat.mtime).getTime()) });
                            if (stat.ctime && exif.length === 0) lines.push({ label: tc.created, value: formatDate(new Date(stat.ctime).getTime()) });
                          } catch {}
                          lines.push(...exif);
                          setDetailsName(selectedItem.name);
                          setDetailsData(lines);
                          setDetailsTitle(selectedItem.isDirectory ? tf.folderInfo : tc.fileInfo);
                          setShowDetailsModal(true);
                      }}
                    >
                      <Ionicons name="information-circle-outline" size={20} color={colors.textPrimary} />
                      <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tc.info}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.sheetAction} onPress={() => handleDelete()}>
                      <Ionicons name="trash-outline" size={20} color={colors.deleteRed} />
                      <Text style={[styles.sheetActionText, { color: colors.deleteRed }]}>{tc.delete}</Text>
                    </TouchableOpacity>
                    {!selectedItem?.isDirectory && (selectedItem?.name.toLowerCase().endsWith('.zip') || selectedItem?.name.toLowerCase().endsWith('.7z')) && (
                      <TouchableOpacity style={styles.sheetAction} onPress={() => handleUnzip()}>
                        <Ionicons name="archive-outline" size={20} color={colors.green} />
                        <Text style={[styles.sheetActionText, { color: colors.green }]}>
                          {selectedItem?.name.toLowerCase().endsWith('.7z') ? tf.extract7z : tf.extractZip}
                        </Text>
                      </TouchableOpacity>
                    )}
                    <View style={[styles.sheetDivider, { backgroundColor: colors.border }]} />
                    <TouchableOpacity style={styles.sheetAction} onPress={() => openPicker('copy')}>
                        <Ionicons name="copy-outline" size={20} color={colors.textPrimary} />
                        <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.copy}</Text>
                      </TouchableOpacity>
                    <TouchableOpacity style={styles.sheetAction} onPress={() => openPicker('move')}>
                      <Ionicons name="arrow-redo-outline" size={20} color={colors.textPrimary} />
                      <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.move}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.sheetAction} onPress={() => { setRenameValue(selectedItem?.name ?? ''); setShowRename(true); }}>
                      <Ionicons name="pencil-outline" size={20} color={colors.textPrimary} />
                      <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.rename}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.sheetAction} onPress={handleToggleHidden}>
                      <Ionicons name={selectedItem?.name.startsWith('.') ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.textPrimary} />
                      <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>
                        {selectedItem?.name.startsWith('.') ? tf.unhide : tf.hide}
                      </Text>
                    </TouchableOpacity>
                    {!selectedItem?.isDirectory && selectedItem?.name.toLowerCase().endsWith('.txt') && (
                      <TouchableOpacity style={styles.sheetAction} onPress={() => handleOpenTextEdit(selectedItem)}>
                        <Ionicons name="create-outline" size={20} color={colors.blue} />
                        <Text style={[styles.sheetActionText, { color: colors.blue }]}>{tf.edit}</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.sheetAction} onPress={closeSheet}>
                      <Ionicons name="close-outline" size={20} color={colors.textMuted} />
                      <Text style={[styles.sheetActionText, { color: colors.textMuted }]}>{tc.cancel}</Text>
                    </TouchableOpacity>
                  </>
                )}
              </Pressable>
              </ScrollView>
            </Animated.View>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showPicker} transparent={false} animationType="slide" onRequestClose={() => setShowPicker(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={[styles.header, { backgroundColor: colors.background }]}>
            <View style={styles.headerRow}>
              <TouchableOpacity
                onPress={() => {
                  if (pickerPath === ROOT_PATH || volumes.some(v => pickerPath === `file://${v.path}/`)) { setShowPicker(false); }
                  else {
                    const parent = pickerPath.endsWith('/') ? pickerPath.slice(0, -1) : pickerPath;
                    const up = parent.substring(0, parent.lastIndexOf('/') + 1);
                    setPickerPath(up);
                    loadPickerDir(up);
                  }
                }}
                style={styles.backBtn}
              >
                <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={[styles.title, { color: colors.textPrimary }, arSpacing()]} numberOfLines={1}>
              {pendingMultiItems.current.length > 0
                ? (multiPasteMode === 'copy' ? tf.copyTo : tc.moveTo)
                : (pickerMode === 'copy' ? tf.copyTo : tc.moveTo)}
              </Text>
              <View style={styles.backBtn} />
            </View>
            <Text style={[styles.pathSegment, { color: colors.textMuted, paddingLeft: 52, paddingBottom: 4 }]}>
            {(() => {
                let display = pickerPath.replace('file:///storage/emulated/0/', tf.storage + '/');
                const sdVol = volumes.find(v => v.type === 'sdcard' && pickerPath.includes(v.path));
                if (sdVol) display = display.replace(`file://${sdVol.path}/`, `${sdVol.name}/`).replace(`file://${sdVol.path}`, sdVol.name);
                return display.split('/').filter(Boolean).map((seg: string) => { try { return decodeURIComponent(seg); } catch { return seg; } }).join('/');
              })()}
            </Text>
            {volumes.length > 1 && (pickerPath === ROOT_PATH || !pickerPath.includes('/storage/emulated/0/')) && (
              <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
                {volumes.map(vol => (
                  <TouchableOpacity
                    key={vol.path}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 6,
                      paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
                      backgroundColor: pickerPath.includes(vol.path) ? colors.blue : colors.surface
                    }}
                    onPress={() => {
                      const newPath = `file://${vol.path}/`;
                      setPickerPath(newPath);
                      loadPickerDir(newPath);
                    }}
                  >
                    <Ionicons
                      name={vol.type === 'sdcard' ? 'card-outline' : 'phone-portrait-outline'}
                      size={14}
                      color={pickerPath.includes(vol.path) ? '#fff' : colors.textSecondary}
                    />
                    <Text style={{ fontSize: 12, fontWeight: '500', color: pickerPath.includes(vol.path) ? '#fff' : colors.textSecondary }}>
                      {vol.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
          {pickerLoading ? (
            <View style={styles.centered}><ActivityIndicator color={colors.blue} /></View>
          ) : pickerItems.length === 0 && pickerFiles.length === 0 ? (
            <View style={styles.centered}><Text style={[styles.emptyText, { color: colors.textMuted }]}>{tc.folderEmpty}</Text></View>
          ) : (
            <FlatList
              data={[...pickerItems, ...pickerFiles]}
              keyExtractor={item => item.uri}
              contentContainerStyle={[styles.listContent, { paddingBottom: 100 }]}
              showsVerticalScrollIndicator={false}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[styles.row, { borderBottomColor: colors.border }]}
                  onPress={() => { if (item.isDirectory) { setPickerPath(item.uri); loadPickerDir(item.uri); } }}
                  activeOpacity={item.isDirectory ? 0.6 : 1}
                >
                  <View style={[styles.fileIcon, { backgroundColor: (item.isDirectory ? colors.yellow : getFileColor(item.name)) + '22' }]}>
                    {item.isDirectory ? (
                      <Ionicons name="folder" size={22} color={colors.yellow} />
                    ) : isImageFile(item.name) ? (
                      <Image source={{ uri: item.uri }} style={styles.thumbnail} resizeMode="cover" />
                    ) : isVideoFile(item.name) ? (
                      <VideoThumb uri={item.uri} style={styles.thumbnail} />
                    ) : (
                      <Ionicons name={getFileIcon(item.name) as any} size={20} color={getFileColor(item.name)} />
                    )}
                  </View>
                  <View style={styles.fileInfo}>
                    <Text style={[styles.fileName, { color: colors.textPrimary}]} numberOfLines={1}>{item.name}</Text>
                  </View>
                  {item.isDirectory && <Ionicons name="chevron-forward" size={16} color={colors.textDisabled} />}
                </TouchableOpacity>
              )}
            />
          )}
          <View style={[styles.pickerFooter, { borderTopColor: colors.border }]}>
            <TouchableOpacity style={[styles.pickerCancelBtn, { backgroundColor: colors.surface }]} onPress={() => setShowPicker(false)}>
              <Text style={[styles.pickerCancelText, { color: colors.textSecondary }]}>{tc.cancel}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.pickerPasteBtn} onPress={pendingMultiItems.current.length > 0 ? handleMultiPaste : handlePaste}>
              <Ionicons name="checkmark" size={18} color="#fff" style={{ marginRight: 6 }} />
              <Text style={styles.pickerPasteText}>
                {pendingMultiItems.current.length > 0
                  ? (multiPasteMode === 'copy' ? tf.copyHere : tc.moveHere)
                  : (pickerMode === 'copy' ? tf.copyHere : tc.moveHere)}
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
      {/* Zip password modal */}
      <Modal visible={showZipPassword} transparent animationType="fade" onRequestClose={() => setShowZipPassword(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={SCREEN_WIDTH < SCREEN_HEIGHT ? 'height' : undefined}>
        <Pressable style={[styles.centeredOverlay, { paddingTop: SCREEN_WIDTH < SCREEN_HEIGHT ? '50%' : '10%' }]} onPress={() => setShowZipPassword(false)}>
            <Pressable style={[styles.passwordModal, { backgroundColor: colors.card }]}>
              <View style={styles.passwordModalHeader}>
                <Text style={[styles.passwordModalTitle, { color: colors.textPrimary }]}>{tf.protectPw}</Text>
                <TouchableOpacity onPress={() => setShowZipPassword(false)}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.passwordModalSub, { color: colors.textMuted }]}>{tf.zipOptional}</Text>
              <TextInput
                style={[styles.renameInput, { backgroundColor: colors.surface, color: colors.textPrimary, marginTop: 12 }]}
                value={zipPasswordValue}
                onChangeText={setZipPasswordValue}
                placeholder={tf.enterPasswordPh}
                placeholderTextColor={colors.textMuted}
                secureTextEntry
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => handleMultiZip(zipPasswordValue)}
              />
              <View style={[styles.renameActions, { marginTop: 12 }]}>
                <TouchableOpacity style={[styles.renameCancelBtn, { backgroundColor: colors.surface }]} onPress={() => setShowZipPassword(false)}>
                  <Text style={[styles.renameCancelText, { color: colors.textSecondary }]}>{tc.cancel}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.renameConfirmBtn} onPress={() => handleMultiZip(zipPasswordValue)}>
                  <Text style={styles.renameConfirmText}>{tf.createZip}</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
          </KeyboardAvoidingView>
      </Modal>

      {/* Unzip password modal */}
      <Modal visible={showUnzipPassword} transparent animationType="fade" onRequestClose={() => { setShowUnzipPassword(false); pendingUnzipItem.current = null; }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={SCREEN_WIDTH < SCREEN_HEIGHT ? (Platform.OS === 'android' ? 'height' : 'padding') : undefined}>
        <Pressable style={[styles.centeredOverlay, { paddingTop: SCREEN_WIDTH < SCREEN_HEIGHT ? '50%' : '10%' }]} onPress={() => setShowUnzipPassword(false)}>
            <Pressable style={[styles.passwordModal, { backgroundColor: colors.card }]}>
              <View style={styles.passwordModalHeader}>
              <Text style={[styles.passwordModalTitle, { color: colors.textPrimary }]}>
                {pendingUnzipItem.current?.name.toLowerCase().endsWith('.7z') ? tf.extract7z : tf.extractZip}
              </Text>
                <TouchableOpacity onPress={() => setShowUnzipPassword(false)}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.passwordModalSub, { color: colors.textMuted }]}>{tf.leaveBlankPw}</Text>
              <TextInput
                style={[styles.renameInput, { backgroundColor: colors.surface, color: colors.textPrimary, marginTop: 12 }]}
                value={unzipPasswordValue}
                onChangeText={setUnzipPasswordValue}
                placeholder={tf.enterPasswordPh}
                placeholderTextColor={colors.textMuted}
                secureTextEntry
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => handleUnzip(unzipPasswordValue)}
              />
              <View style={[styles.renameActions, { marginTop: 12 }]}>
                <TouchableOpacity style={[styles.renameCancelBtn, { backgroundColor: colors.surface }]} onPress={() => { setShowUnzipPassword(false); pendingUnzipItem.current = null; }}>
                  <Text style={[styles.renameCancelText, { color: colors.textSecondary }]}>{tc.cancel}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.renameConfirmBtn} onPress={() => handleUnzip(unzipPasswordValue)}>
                  <Text style={styles.renameConfirmText}>{tf.extract}</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
      <Modal
        visible={qrModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setQrModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.qrOverlay}
          activeOpacity={1}
          onPress={() => setQrModalVisible(false)}
        >
          <View style={[styles.qrCard, { backgroundColor: colors.modalCard }]} onStartShouldSetResponder={() => true}>
            <TouchableOpacity
              onPress={() => setQrModalVisible(false)}
              style={{ position: 'absolute', top: 12, right: 12, zIndex: 10 }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </TouchableOpacity>
            <Text style={[styles.qrTitle, { color: colors.textPrimary }, lang === 'ar' && { letterSpacing: 0 }, arSpacing()]}>{tf.shareViaQr}</Text>
            <Text style={[styles.qrSub, { color: colors.textMuted }]}>{selectedItem?.name}</Text>
            <Text style={[styles.qrSub, { color: colors.textSecondary, marginBottom: 12 }]}>{tf.scanSameWifi}</Text>
            <View style={{ padding: 16, backgroundColor: '#fff', borderRadius: 12, overflow: 'hidden' }}>
              <QRCode value={qrUrl || 'http://localhost:8080'} size={200} />
            </View>
          </View>
        </TouchableOpacity>
      </Modal>
      {selectMode && selectedUris.size > 0 && (
        <>
          {sharing && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.surface }}>
              <ActivityIndicator size="small" color={colors.blue} />
              <Text style={{ fontSize: 13, color: colors.textSecondary }}>{tf.preparingShare}</Text>
            </View>
          )}
        <View style={{ flexDirection: 'row', padding: 12, gap: 8, borderTopWidth: 0.5, borderTopColor: colors.border, backgroundColor: colors.background, paddingBottom: insets.bottom + 12 }}>
        <TouchableOpacity
            onPress={handleMultiCopy}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="copy-outline" size={20} color={colors.textPrimary} />
            <Text style={{ fontSize: 11, color: colors.textPrimary, marginTop: 2 }}>{tf.copy}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleMultiMove}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="arrow-redo-outline" size={20} color={colors.textPrimary} />
            <Text style={{ fontSize: 11, color: colors.textPrimary, marginTop: 2 }}>{tf.move}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleMultiShare}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: sharing ? colors.surface : colors.blue, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="share-outline" size={20} color={sharing ? colors.textMuted : '#fff'} />
            <Text style={{ fontSize: 11, color: sharing ? colors.textMuted : '#fff', marginTop: 2 }}>{tc.share}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleMultiVault}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="shield-checkmark-outline" size={20} color={isPro ? colors.blue : colors.textMuted} />
            <Text style={{ fontSize: 11, color: isPro ? colors.blue : colors.textMuted, marginTop: 2 }}>{tf.vault}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => handleMultiZip()}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="archive-outline" size={20} color={colors.textPrimary} />
            <Text style={{ fontSize: 11, color: colors.textPrimary, marginTop: 2 }}>{tf.zip}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleMultiDelete}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="trash-outline" size={20} color={colors.deleteRed} />
            <Text style={{ fontSize: 11, color: colors.deleteRed, marginTop: 2 }}>{tc.delete}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShowMoreSheet(true)}
            disabled={sharing || zipping || deleting || vaulting || multiPasting}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 12 }}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={colors.textPrimary} />
            <Text style={{ fontSize: 11, color: colors.textPrimary, marginTop: 2 }}>{tf.more}</Text>
          </TouchableOpacity>
          </View>
        </>
      )}
      <Modal visible={showMoreSheet} transparent animationType="none" onRequestClose={() => setShowMoreSheet(false)}>
        <Pressable style={styles.overlay} onPress={() => setShowMoreSheet(false)}>
          <Animated.View
            style={SCREEN_WIDTH > SCREEN_HEIGHT
              ? [styles.sheetLandscape, { backgroundColor: colors.card, maxHeight: SCREEN_HEIGHT * 0.9 }]
              : [styles.sheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]
            }
          >
            {SCREEN_WIDTH > SCREEN_HEIGHT
              ? <TouchableOpacity onPress={() => setShowMoreSheet(false)} style={{ alignSelf: 'flex-end', padding: 4 }}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              : <View style={[styles.sheetHandle, { backgroundColor: colors.textDisabled }]} />
            }
            <TouchableOpacity style={styles.sheetAction} onPress={() => { setShowMoreSheet(false); setTimeout(() => setShowMultiRename(true), 150); }}>
              <Ionicons name="pencil-outline" size={20} color={colors.textPrimary} />
              <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.multiRename}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetAction} onPress={() => { setShowMoreSheet(false); handleMultiInfo(); }}>
              <Ionicons name="information-circle-outline" size={20} color={colors.textPrimary} />
              <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tc.info}</Text>
            </TouchableOpacity>
            {Array.from(selectedItemsMap.values()).some(f => isImageFile(f.name)) && (
              <TouchableOpacity style={styles.sheetAction} onPress={() => { setShowMoreSheet(false); handleCreatePdf(); }}>
                <Ionicons name="document-outline" size={20} color={colors.blue} />
                <Text style={[styles.sheetActionText, { color: colors.blue }]}>{tf.createPdf}</Text>
              </TouchableOpacity>
            )}
            {Array.from(selectedItemsMap.values()).some(f => f.name.toLowerCase().endsWith('.pdf')) && (
              <TouchableOpacity style={styles.sheetAction} onPress={handleMergePdfs}>
                <Ionicons name="documents-outline" size={20} color={colors.blue} />
                <Text style={[styles.sheetActionText, { color: colors.blue }]}>{tf.mergePdfs}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.sheetAction} onPress={() => setShowMoreSheet(false)}>
              <Ionicons name="close-outline" size={20} color={colors.textMuted} />
              <Text style={[styles.sheetActionText, { color: colors.textMuted }]}>{tc.cancel}</Text>
            </TouchableOpacity>
          </Animated.View>
        </Pressable>
      </Modal>
      {/* Sort sheet */}
      <Modal visible={showSortSheet} transparent animationType="fade" onRequestClose={() => setShowSortSheet(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: SCREEN_WIDTH > SCREEN_HEIGHT ? 'center' : 'flex-end', alignItems: SCREEN_WIDTH > SCREEN_HEIGHT ? 'center' : 'stretch' }}>
          {/* Backdrop behind the sheet: tapping outside closes it, and the sheet scrolls freely. */}
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setShowSortSheet(false)} />
          <View style={{ backgroundColor: colors.card, borderRadius: SCREEN_WIDTH > SCREEN_HEIGHT ? 20 : 0, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, gap: 8, paddingBottom: insets.bottom + 24, width: SCREEN_WIDTH > SCREEN_HEIGHT ? '50%' : undefined, maxHeight: SCREEN_HEIGHT * 0.85 }}>
            {SCREEN_WIDTH > SCREEN_HEIGHT ? (
              <TouchableOpacity onPress={() => setShowSortSheet(false)} style={{ alignSelf: 'flex-end', padding: 4, marginBottom: 4 }}>
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            ) : (
              <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: colors.textDisabled, alignSelf: 'center', marginBottom: 16 }} />
            )}
            {/* Options and the hidden-files switch scroll together; Cancel stays pinned below. */}
            <ScrollView showsVerticalScrollIndicator persistentScrollbar bounces={false} overScrollMode="never" style={{ flexGrow: 0, flexShrink: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: '500', color: colors.textMuted, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>{tf.sortBy}</Text>
              {([
                { key: 'name_asc', label: tf.nameAZ },
                { key: 'name_desc', label: tf.nameZA },
                { key: 'size_desc', label: tf.sizeLargest },
                { key: 'size_asc', label: tf.sizeSmallest },
                { key: 'date_desc', label: tf.dateNewest },
                { key: 'date_asc', label: tf.dateOldest },
              ] as { key: SortKey; label: string }[]).map(({ key, label }) => (
                <TouchableOpacity
                  key={key}
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderBottomWidth: 0.5, borderBottomColor: colors.border }}
                  onPress={() => { setSortKey(key); setShowSortSheet(false); }}
                >
                  <Text style={{ fontSize: 15, color: sortKey === key ? colors.blue : colors.textPrimary, fontWeight: sortKey === key ? '600' : '400' }}>
                    {label}
                  </Text>
                  {sortKey === key && <Ionicons name="checkmark" size={18} color={colors.blue} />}
                </TouchableOpacity>
              ))}
            <TouchableOpacity
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderTopWidth: 0.5, borderTopColor: colors.border, marginTop: 4 }}
              onPress={toggleHidden}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, marginRight: 12 }}>
                <Ionicons name={showHidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={showHidden ? colors.blue : colors.textSecondary} />
                <Text style={{ fontSize: 15, color: colors.textPrimary, flex: 1 }}>{tf.showHidden}</Text>
              </View>
              <View style={{ width: 44, height: 26, borderRadius: 13, flexShrink: 0, backgroundColor: showHidden ? colors.blue : colors.border, justifyContent: 'center', paddingHorizontal: 3 }}>
                <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', alignSelf: showHidden ? 'flex-end' : 'flex-start' }} />
              </View>
            </TouchableOpacity>
            </ScrollView>
            <TouchableOpacity style={{ alignItems: 'center', paddingVertical: 14, backgroundColor: colors.surface, borderRadius: 10, marginTop: 4 }} onPress={() => setShowSortSheet(false)}>
              <Text style={{ fontSize: 14, fontWeight: '500', color: colors.textSecondary }}>{tc.cancel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {/* FAB — only when not in select mode */}
      {!selectMode && (
        <TouchableOpacity
          onPress={() => { setNewItemName(''); setShowCreateSheet(true); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); }}
          style={{
            position: 'absolute',
            bottom: insets.bottom + 24,
            right: 24,
            width: 52,
            height: 52,
            borderRadius: 26,
            backgroundColor: colors.blue,
            alignItems: 'center',
            justifyContent: 'center',
            elevation: 4,
          }}
        >
          <Ionicons name="add" size={28} color="#fff" />
        </TouchableOpacity>
      )}
      {/* Create sheet — New Folder / New Text File picker */}
      <Modal visible={showCreateSheet} transparent animationType="fade" onRequestClose={() => setShowCreateSheet(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' }}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setShowCreateSheet(false)} />
          <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 20, width: SCREEN_WIDTH > SCREEN_HEIGHT ? SCREEN_WIDTH * 0.4 : SCREEN_WIDTH - 64 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary, marginBottom: 16 }}>{tf.createNew}</Text>
            <TouchableOpacity
              style={[styles.sheetAction]}
              onPress={() => { setShowCreateSheet(false); setTimeout(() => setShowNewFolder(true), 150); }}
            >
              <Ionicons name="folder-outline" size={22} color={colors.yellow} />
              <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.newFolder}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sheetAction]}
              onPress={() => { setShowCreateSheet(false); setTimeout(() => setShowNewTextFile(true), 150); }}
            >
              <Ionicons name="document-text-outline" size={22} color={colors.blue} />
              <Text style={[styles.sheetActionText, { color: colors.textPrimary }]}>{tf.newTextFile}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sheetAction]}
              onPress={() => setShowCreateSheet(false)}
            >
              <Ionicons name="close-outline" size={22} color={colors.textMuted} />
              <Text style={[styles.sheetActionText, { color: colors.textMuted }]}>{tc.cancel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* New Folder modal */}
      <Modal visible={showNewFolder} transparent animationType="fade" onRequestClose={() => { setShowNewFolder(false); setNewItemName(''); }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: SCREEN_WIDTH > SCREEN_HEIGHT ? 0 : 24, paddingBottom: SCREEN_WIDTH > SCREEN_HEIGHT ? 0 : SCREEN_HEIGHT * 0.35 }}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => { setShowNewFolder(false); setNewItemName(''); }} />
            <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 20, width: SCREEN_WIDTH > SCREEN_HEIGHT ? SCREEN_WIDTH * 0.4 : '100%' }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary }}>{tf.newFolder}</Text>
                <TouchableOpacity onPress={() => { setShowNewFolder(false); setNewItemName(''); }}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <TextInput
                style={[styles.renameInput, { backgroundColor: colors.surface, color: colors.textPrimary }]}
                value={newItemName}
                onChangeText={setNewItemName}
                placeholder={tf.folderNamePh}
                autoFocus
                placeholderTextColor={colors.textMuted}
                returnKeyType="done"
                onSubmitEditing={handleCreateFolder}
              />
              <View style={[styles.renameActions, { marginTop: 12 }]}>
                <TouchableOpacity style={[styles.renameCancelBtn, { backgroundColor: colors.surface }]} onPress={() => { setShowNewFolder(false); setNewItemName(''); }}>
                  <Text style={[styles.renameCancelText, { color: colors.textSecondary }]}>{tc.cancel}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.renameConfirmBtn, creatingItem && { opacity: 0.6 }]}
                  onPress={handleCreateFolder}
                  disabled={creatingItem}
                >
                  {creatingItem ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.renameConfirmText}>{tf.create}</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </View>
      </Modal>

      {/* New Text File modal */}
      <Modal visible={showNewTextFile} animationType="slide" onRequestClose={() => { setShowNewTextFile(false); setNewItemName(''); setTextFileContent(''); setEditingFile(null); if (editorListening) ExpoSpeechRecognitionModule.stop(); setEditorListening(false); }}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 0.5, borderBottomColor: colors.border }}>
          <TouchableOpacity onPress={() => { setShowNewTextFile(false); setNewItemName(''); setTextFileContent(''); setEditingFile(null); if (editorListening) ExpoSpeechRecognitionModule.stop(); }} style={{ marginRight: 12 }}>
            <Ionicons name="close" size={24} color={colors.textPrimary} />
          </TouchableOpacity>
            <TextInput
              style={{ flex: 1, fontSize: 16, fontWeight: '500', color: colors.textPrimary, padding: 0 }}
              value={newItemName}
              onChangeText={setNewItemName}
              placeholder={tf.fileNamePh}
              placeholderTextColor={colors.textMuted}
              autoFocus={!editingFile}
              editable={!editingFile}
              returnKeyType="next"
              autoCapitalize="none"
            />
            <View style={{ position: 'relative', marginLeft: 8 }}>
              {editorMicTooltip && (
                <View style={{
                  position: 'absolute', bottom: 40, right: 0,
                  backgroundColor: '#222', paddingHorizontal: 12, paddingVertical: 8,
                  borderRadius: 10, width: 200, zIndex: 10,
                }}>
                  <Text style={{ color: '#fff', fontSize: 11, lineHeight: 16 }}>
                    {tf.micAccess}
                  </Text>
                </View>
              )}
              <TouchableOpacity onPress={toggleEditorListening} style={{ padding: 8 }}>
                <Ionicons
                  name={editorListening ? 'stop-circle' : 'mic-outline'}
                  size={22}
                  color={editorListening ? colors.deleteRed : colors.textMuted}
                />
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              onPress={handleCreateTextFile}
              disabled={creatingItem}
              style={{ marginLeft: 12, backgroundColor: colors.blue, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, opacity: creatingItem ? 0.6 : 1 }}
            >
              {creatingItem
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>{editingFile ? tf.save : tf.create}</Text>
              }
            </TouchableOpacity>
          </View>
          <TextEditorView
            style={{ flex: 1 }}
            value={textFileContent}
            onTextChange={(e) => setTextFileContent(e.nativeEvent.value)}
            placeholder={tf.startTypingPh}
            color={colors.textPrimary}
            placeholderColor={colors.textMuted}
          />
        </SafeAreaView>
      </Modal>
      <Modal visible={videoSummaryVisible} transparent animationType="fade" onRequestClose={() => {
        setVideoSummaryVisible(false);
        videoFrames.forEach(f => RNFS.unlink(f.path).catch(() => {}));
      }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' }}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => {
            setVideoSummaryVisible(false);
            videoFrames.forEach(f => RNFS.unlink(f.path).catch(() => {}));
          }} />
          <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 20, width: SCREEN_WIDTH > SCREEN_HEIGHT ? SCREEN_WIDTH * 0.5 : SCREEN_WIDTH - 48 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary }}>{tf.videoSummary}</Text>
              <TouchableOpacity onPress={() => {
                  setVideoSummaryVisible(false);
                  videoFrames.forEach(f => RNFS.unlink(f.path).catch(() => {}));
                }}>
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            {loadingVideoSummary ? (
              <View style={{ alignItems: 'center', paddingVertical: 32 }}>
                <ActivityIndicator color={colors.blue} />
                <Text style={{ fontSize: 13, color: colors.textMuted, marginTop: 12 }}>{tf.analysingVideo}</Text>
              </View>
            ) : (
              <>
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 16 }}>
                  {videoFrames.map((frame, i) => (
                    <View key={i} style={{ flex: 1, aspectRatio: 16/9, borderRadius: 8, overflow: 'hidden', backgroundColor: colors.surface }}>
                      <Image source={{ uri: 'file://' + frame.path }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                    </View>
                  ))}
                </View>
                {videoLabels.length > 0 && (
                  <>
                    <Text style={{ fontSize: 11, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>{tf.detected}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {videoLabels.map((label, i) => (
                        <View key={i} style={{ backgroundColor: colors.surface, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 }}>
                          <Text style={{ fontSize: 12, color: colors.textSecondary }}>{label}</Text>
                        </View>
                      ))}
                    </View>
                  </>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>
      {/* File Details Modal */}
      <FileDetailsModal visible={showDetailsModal} name={detailsName} title={detailsTitle} data={detailsData} onClose={() => setShowDetailsModal(false)} />
      <Modal visible={showMultiRename} transparent animationType="fade" onRequestClose={() => { setShowMultiRename(false); setMultiRenameBase(''); }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={undefined}>
          <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: SCREEN_WIDTH > SCREEN_HEIGHT ? SCREEN_WIDTH * 0.2 : 24, paddingBottom: SCREEN_WIDTH > SCREEN_HEIGHT ? 0 : SCREEN_HEIGHT * 0.3 }}
            onPress={() => { setShowMultiRename(false); setMultiRenameBase(''); }}>
            <Pressable style={{ backgroundColor: colors.card, borderRadius: 16, padding: 20, width: '100%' }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary }}>
                  {tf.renameNFiles(Array.from(selectedItemsMap.values()).filter(f => !f.isDirectory).length)}
                </Text>
                <TouchableOpacity onPress={() => { setShowMultiRename(false); setMultiRenameBase(''); }}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <Text style={{ fontSize: 13, color: colors.textMuted, marginBottom: 12 }}>
                {tf.filesWillBeNamed(multiRenameBase.trim() || tf.namePlaceholder)}
              </Text>
              <TextInput
                style={{ backgroundColor: colors.surface, borderRadius: 10, padding: 12, fontSize: 14, color: colors.textPrimary, marginBottom: 16 }}
                value={multiRenameBase}
                onChangeText={setMultiRenameBase}
                placeholder={tf.baseNamePh}
                placeholderTextColor={colors.textMuted}
                autoFocus
                autoCapitalize="none"
                returnKeyType="next"
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  style={{ flex: 1, padding: 12, borderRadius: 10, backgroundColor: colors.surface, alignItems: 'center' }}
                  onPress={() => { setShowMultiRename(false); setMultiRenameBase(''); }}
                >
                  <Text style={{ fontSize: 14, color: colors.textSecondary }}>{tc.cancel}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, padding: 12, borderRadius: 10, backgroundColor: multiRenameBase.trim() ? colors.blue : colors.textDisabled, alignItems: 'center' }}
                  onPress={() => {
                    if (!multiRenameBase.trim()) return;
                    setShowMultiRename(false);
                    setTimeout(() => setMultiRenamePickerVisible(true), 300);
                  }}
                  disabled={!multiRenameBase.trim()}
                >
                  <Text style={{ fontSize: 14, color: '#fff', fontWeight: '500' }}>{tf.chooseLocation}</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={extractedText !== null} transparent animationType="fade" onRequestClose={() => setExtractedText(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' }}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setExtractedText(null)} />
          <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 20, width: SCREEN_WIDTH > SCREEN_HEIGHT ? SCREEN_WIDTH * 0.5 : SCREEN_WIDTH - 48, maxHeight: SCREEN_HEIGHT * 0.8 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary }}>{tf.extractedText}</Text>
              <TouchableOpacity onPress={() => setExtractedText(null)}>
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            {extractedText ? (
              <>
                <ScrollView style={{ maxHeight: SCREEN_HEIGHT * (SCREEN_WIDTH > SCREEN_HEIGHT ? 0.5 : 0.45) }} showsVerticalScrollIndicator={true} bounces={true} nestedScrollEnabled={true}>
                  <Text style={{ fontSize: 14, color: colors.textPrimary, lineHeight: 22 }} selectable>{extractedText}</Text>
                </ScrollView>
                <TouchableOpacity
                  onPress={async () => {
                    await Clipboard.setStringAsync(extractedText ?? '');
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                    Alert.alert(tf.copied, tf.textCopied);
                  }}
                  style={{ marginTop: 16, backgroundColor: colors.blue, borderRadius: 10, padding: 12, alignItems: 'center' }}
                >
                  <Text style={{ color: '#fff', fontWeight: '500' }}>{tf.copyText}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <Text style={{ fontSize: 14, color: colors.textMuted, textAlign: 'center', paddingVertical: 24 }}>{tf.noTextFound}</Text>
            )}
          </View>
        </View>
      </Modal>
      {/* Tag picker modal */}
      <TagPickerModal
        visible={showTagPicker}
        item={pendingItem.current}
        onClose={() => setShowTagPicker(false)}
      />
      <FolderPickerModal
        visible={multiRenamePickerVisible}
        onClose={() => setMultiRenamePickerVisible(false)}
        onSave={(folderPath) => handleMultiRename(folderPath)}
        defaultPath="/storage/emulated/0/"
        defaultLabel={tf.internalStorage}
        defaultSubLabel={tf.rootOfInternal}
        title={tf.saveRenamed}
      />
      <Modal visible={viewerUri !== null} transparent={false} animationType="fade" onRequestClose={() => setViewerUri(null)} statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <StatusBar barStyle="light-content" backgroundColor="#000" />
          {viewerUri && (
            <MediaViewerView
              uri={viewerUri}
              onTap={() => setViewerUri(null)}
              style={StyleSheet.absoluteFill}
            />
          )}
          <SafeAreaView style={{ position: 'absolute', bottom: 0, left: 0, right: 0 }} pointerEvents="box-none">
            <View style={{ alignItems: 'center', paddingBottom: 24 }}>
              <View style={{ flexDirection: 'row', gap: 0, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 30, overflow: 'hidden' }}>
                <TouchableOpacity onPress={async () => {
                  if (!viewerUri) return;
                  try { await shareFiles([toPath(viewerUri)], 'image/*'); } catch {}
                }} style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
                  <Ionicons name="share-outline" size={22} color="#222" />
                </TouchableOpacity>
                <View style={{ width: 0.5, backgroundColor: 'rgba(0,0,0,0.15)', marginVertical: 10 }} />
                <TouchableOpacity onPress={async () => {
                  if (!viewerUri) return;
                  try { await openFileNative(toPath(viewerUri), getMimeType(viewerUri.split('/').pop() ?? '')); } catch {}
                }} style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
                  <Ionicons name="open-outline" size={22} color="#222" />
                </TouchableOpacity>
              </View>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
      <VideoPlayerModal uri={playerUri} onClose={() => setPlayerUri(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  pathRow: { flexDirection: 'row', flexWrap: 'wrap', paddingLeft: 52, paddingBottom: 4 },
  pathSegment: { fontSize: 12 },
  pathSegmentActive: { color: '#2E7D32', fontWeight: '600' },
  backBtn: { width: 36, height: 36, justifyContent: 'center' },
  title: { flex: 1, fontSize: 20, fontWeight: '500', letterSpacing: -0.5, textAlign: 'center' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 14 },
  listContent: { paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 0.5 },
  fileIcon: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: 12, overflow: 'hidden' },
  thumbnail: { width: 40, height: 40, borderRadius: 10 },
  extLabel: { fontSize: 9, fontWeight: '500' },
  dotsBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  fileInfo: { flex: 1 },
  fileName: { fontSize: 14, fontWeight: '500', marginBottom: 2 },
  fileMeta: { fontSize: 11 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16 },
  sheetLandscape: { borderRadius: 20, paddingHorizontal: 24, paddingVertical: 16, width: '60%', maxHeight: '90%', alignSelf: 'center', marginTop: 'auto', marginBottom: 'auto' },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 12, marginBottom: 16 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 12 },
  sheetIcon: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  sheetThumb: { width: 44, height: 44 },
  sheetFileInfo: { flex: 1 },
  sheetFileName: { fontSize: 14, fontWeight: '500', marginBottom: 2 },
  sheetFileMeta: { fontSize: 12 },
  sheetDivider: { height: 0.5, marginVertical: 8 },
  sheetAction: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  sheetActionText: { fontSize: 15 },
  renameWrap: { paddingVertical: 12, gap: 12 },
  renameInput: { borderRadius: 10, padding: 12, fontSize: 14 },
  renameActions: { flexDirection: 'row', gap: 8 },
  renameCancelBtn: { flex: 1, padding: 12, borderRadius: 10, alignItems: 'center' },
  renameCancelText: { fontSize: 14 },
  renameConfirmBtn: { flex: 1, padding: 12, borderRadius: 10, backgroundColor: '#185FA5', alignItems: 'center' },
  renameConfirmText: { fontSize: 14, color: '#fff', fontWeight: '500' },
  pickerFooter: { flexDirection: 'row', gap: 8, padding: 16, borderTopWidth: 0.5 },
  pickerCancelBtn: { flex: 1, padding: 14, borderRadius: 12, alignItems: 'center' },
  pickerCancelText: { fontSize: 14, fontWeight: '500' },
  pickerPasteBtn: { flex: 2, flexDirection: 'row', padding: 14, borderRadius: 12, backgroundColor: '#185FA5', alignItems: 'center', justifyContent: 'center' },
  pickerPasteText: { fontSize: 14, color: '#fff', fontWeight: '600' },
  busyBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  busyText: { fontSize: 13 },
  passwordModal: {
    width: '85%',
    maxWidth: 400,
    borderRadius: 16,
    padding: 20,
  },
  passwordModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  passwordModalTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  passwordModalSub: {
    fontSize: 13,
  },
  centeredOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-start', alignItems: 'center' },
  qrCard: { borderRadius: 16, padding: 16, paddingBottom: 24, alignItems: 'center', margin: 32, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 16, elevation: 8, overflow: 'hidden' },
  qrTitle: { fontSize: 18, fontWeight: '600', marginBottom: 4, letterSpacing: -0.3 },
  qrSub: { fontSize: 12, textAlign: 'center', marginBottom: 4 },
  qrOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center' },
  txtPreviewCard: { borderRadius: 8, borderWidth: 0.5, padding: 10, marginBottom: 8 },
  txtPreviewText: { fontSize: 12, lineHeight: 18, fontFamily: 'monospace' },
});
