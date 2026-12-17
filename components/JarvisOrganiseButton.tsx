import React, { useState } from 'react';
import { Alert, ActivityIndicator, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  organiseFolderWithJarvis,
  JarvisFolderItem,
  JarvisOrganisationPlan,
} from '@/modules/jarvis';
import { undoOrganisation, clearOrganisation, ORGANISE_SOURCE } from '@/modules/organiseUndo';
import { runMoves, PlannedMove } from '@/modules/fileMoves';
import { toPath } from '@/utils/files';
import { useTheme } from '@/hooks/useTheme';
import { useLanguage } from '@/modules/appLanguage';
import { commonText } from '@/modules/i18n/common';
import { organiseText } from '@/modules/i18n/organiseText';
import { Cancellable } from '@shopify/flash-list';

export type JarvisOrganiseItem = JarvisFolderItem & {
  uri: string;
  date?: number;
};

type Props = {
  currentPath: string;
  items: JarvisOrganiseItem[];
  disabled?: boolean;
  onComplete: () => void;
};

function basePath(path: string) {
  return toPath(path).replace(/\/$/, '');
}

function buildSummary(plan: JarvisOrganisationPlan) {
  const counts = new Map<string, number>();
  for (const move of plan.moves) {
    counts.set(move.destination, (counts.get(move.destination) || 0) + 1);
  }

  const parts = Array.from(counts.entries())
    .map(([folder, count]) => organiseText().intoFolder(count, folder))
    .join('; ');

  return parts || plan.summary || organiseText().noChanges;
}

export default function JarvisOrganiseButton({
  currentPath,
  items,
  disabled = false,
  onComplete,
}: Props) {
  const { colors } = useTheme();
  const lang = useLanguage();
  const to = organiseText(lang);
  const tc = commonText(lang);
  const [working, setWorking] = useState(false);

  async function executePlan(plan: JarvisOrganisationPlan) {
    setWorking(true);

    try {
      // The plan names files; the engine needs paths. A name that is not
      // in this folder, or is a folder itself, is never moved.
      const base = basePath(currentPath);
      const sourceByName = new Map(items.map(item => [item.name, item]));
      const planned: PlannedMove[] = [];
      let unknown = 0;

      for (const move of plan.moves) {
        const source = sourceByName.get(move.file);
        if (!source || source.isDirectory) {
          unknown++;
          continue;
        }
        planned.push({
          uri: source.uri,
          name: source.name,
          destinationDir: `${base}/${move.destination}`,
        });
      }

      const result = await runMoves(planned, { source: ORGANISE_SOURCE, base });
      const failed = result.failed + unknown;

      try {
        await onComplete();
      } catch (error) {
        console.warn('[AskFiles] JARVIS refresh failed:', error);
      }

      await Haptics.notificationAsync(
        failed > 0 || result.failedFolders > 0
          ? Haptics.NotificationFeedbackType.Warning
          : Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});

      const details = [
        result.moved > 0 ? to.movedN(result.moved) : to.noneMoved,
        result.createdFolders.length > 0 ? to.createdN(result.createdFolders.length) : '',
        result.renamed > 0 ? to.renamedN(result.renamed) : '',
        result.skipped > 0 ? to.skippedN(result.skipped) : '',
        result.failedFolders > 0 ? to.prepFailedN(result.failedFolders) : '',
        failed > 0 ? to.failedN(failed) : '',
      ].filter(Boolean).join(' ');

      if (!result.undoable) {
        Alert.alert('JARVIS', details);
        return;
      }

      Alert.alert('JARVIS', details, [
        {
          text: to.undo,
          onPress: () => {
            void (async () => {
              setWorking(true);

              try {
                const undone = await undoOrganisation();

                try {
                  await onComplete();
                } catch (refreshError) {
                  console.warn('[AskFiles] JARVIS refresh failed:', refreshError);
                }
                Alert.alert('JARVIS', undone.summary);
              } finally {
                setWorking(false);
              }
            })();
          },
        },
        {
          text: to.dismiss,
          style: 'cancel',
           // Clears the record rather than just closing. Nothing reads it
          // today except this prompt, but canUndo() is exported and unused
          // -- the moment it feeds a menu item or a startup check, a record
          // left from last week becomes undoable and would move files that
          // were accepted days ago.
          onPress: () => { void clearOrganisation(); },
        },
      ], {cancelable: false});
    } catch (error: any) {
      const message = (lang === 'en' && error?.message) || to.couldNotFinish;
      Alert.alert('JARVIS', message);
    } finally {
      setWorking(false);
    }
  }

  async function handlePress() {
    if (working || disabled) return;

    setWorking(true);

    try {
      const plan = await organiseFolderWithJarvis(currentPath, items);

      if (plan.moves.length === 0) {
        const message = plan.summary || to.alreadyOrganised;
        Alert.alert('JARVIS', message);
        setWorking(false);
        return;
      }

      const summary = buildSummary(plan);
      const newFolders = plan.create_folders.length > 0
        ? `\n${to.create(plan.create_folders.join(', '))}`
        : '';
      const message = `${summary}.${newFolders}\n\n${to.proceed}`;

      Alert.alert(
        to.title,
        message,
        [
          {
            text: tc.cancel,
            style: 'cancel',
            onPress: () => {
              setWorking(false);
            },
          },
          {
            text: to.organise,
            onPress: () => void executePlan(plan),
          },
        ],
      );
    } catch (error: any) {
      const message = (lang === 'en' && error?.message) || to.couldNotOrganise;
      Alert.alert('JARVIS', message);
      setWorking(false);
    }
  }

  return (
    <TouchableOpacity
      onPress={handlePress}
      disabled={disabled || working}
      activeOpacity={0.7}
      style={{
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {working ? (
        <ActivityIndicator size="small" color={colors.blue} />
      ) : (
        <Ionicons name="sparkles-outline" size={22} color={colors.blue} />
      )}
    </TouchableOpacity>
  );
}
