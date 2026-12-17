/**
 * The plan card under an Ask AI answer: every file the plan would move or
 * send to Trash, and where, with Approve and Cancel. Nothing runs from here
 * on its own -- Approve hands the checked plan back to the screen.
 *
 * Long plans show the first rows and a 'Show all' button, so a 100-file plan
 * renders 20 rows until the user asks for the rest.
 */
import React, { memo, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { useLanguage } from '@/modules/appLanguage';
import { aiPlanText } from '@/modules/i18n/aiPlanText';
import { arSpacing } from '@/utils/arabicText';
import { MAX_ACTIONS } from '@/modules/aiPlan';
import type { CheckedPlan, SafeAction } from '@/modules/aiPlan';

const FIRST_ROWS = 20;

type Props = {
  plan: CheckedPlan;
  onApprove: () => void;
  onCancel: () => void;
  /** False while the plan is running, or before running is available. */
  canApprove: boolean;
  /** True while the approved plan is being carried out. */
  running?: boolean;
};

const Row = memo(function Row({ action, trashLabel }: { action: SafeAction; trashLabel: string }) {
  const { colors } = useTheme();
  const isTrash = action.action === 'trash';
  return (
    <View style={[styles.row, { borderBottomColor: colors.divider }]}>
      <Ionicons
        name={isTrash ? 'trash-outline' : 'folder-open-outline'}
        size={16}
        color={isTrash ? colors.trashAmber : colors.blue}
        style={styles.rowIcon}
      />
      <View style={styles.rowText}>
        <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1} ellipsizeMode="middle">
          {action.name}
        </Text>
        {/* Two lines, each shortened in the middle: a long WhatsApp path
            must never push the destination out of sight. */}
        <Text style={[styles.dest, { color: colors.textMuted }]} numberOfLines={1} ellipsizeMode="middle">
          {action.from}
        </Text>
        <Text style={[styles.dest, { color: colors.textSecondary }]} numberOfLines={1} ellipsizeMode="middle">
          → {isTrash ? trashLabel : action.folder}
        </Text>
      </View>
    </View>
  );
});

export default function AiPlanCard({ plan, onApprove, onCancel, canApprove, running = false }: Props) {
  const { colors } = useTheme();
  const lang = useLanguage();
  const t = aiPlanText(lang);
  const [showAll, setShowAll] = useState(false);

  const { moves, trash } = useMemo(() => {
    let m = 0;
    for (const a of plan.actions) if (a.action === 'move') m++;
    return { moves: m, trash: plan.actions.length - m };
  }, [plan]);

  const rows = showAll ? plan.actions : plan.actions.slice(0, FIRST_ROWS);

  if (!plan.actions.length) {
    // Never leave a summary like 'This will move...' standing on its own:
    // say plainly that there is nothing to approve.
    return (
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        <Text style={[styles.small, { color: colors.textMuted }]}>
          {plan.dropped > 0 ? t.dropped(plan.dropped) : t.nothingToDo}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <Text style={[styles.heading, { color: colors.textPrimary }, arSpacing()]}>
        {t.heading(moves, trash)}
      </Text>

      {rows.map(a => <Row key={a.id} action={a} trashLabel={t.toTrash} />)}

      {plan.actions.length > FIRST_ROWS && (
        <TouchableOpacity onPress={() => setShowAll(v => !v)} style={styles.showAll}>
          <Text style={[styles.showAllText, { color: colors.blue }]}>
            {showAll ? t.showLess : t.showAll(plan.actions.length)}
          </Text>
        </TouchableOpacity>
      )}

      {plan.actions.length >= MAX_ACTIONS && (
        <Text style={[styles.small, { color: colors.textMuted }]}>{t.capped(MAX_ACTIONS)}</Text>
      )}

      {plan.dropped > 0 && (
        <Text style={[styles.small, { color: colors.textMuted }]}>{t.dropped(plan.dropped)}</Text>
      )}
      <Text style={[styles.small, { color: colors.textMuted }]}>{t.note}</Text>

      <View style={styles.buttons}>
        <TouchableOpacity
          style={[styles.button, { backgroundColor: colors.background, opacity: running ? 0.4 : 1 }]}
          onPress={onCancel}
          disabled={running}
        >
          <Text style={[styles.buttonText, { color: colors.textSecondary }]}>{t.cancel}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, { backgroundColor: colors.blue, opacity: canApprove ? 1 : 0.4 }]}
          onPress={onApprove}
          disabled={!canApprove}
        >
          {running
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={[styles.buttonText, { color: '#fff' }]}>{t.approve}</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, padding: 14, gap: 8 },
  heading: { fontSize: 15, fontWeight: '600', textAlign: 'left' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  rowIcon: { marginRight: 10 },
  rowText: { flex: 1 },
  name: { fontSize: 13, fontWeight: '500', textAlign: 'left' },
  dest: { fontSize: 12, marginTop: 2, textAlign: 'left' },
  showAll: { paddingVertical: 6 },
  showAllText: { fontSize: 13, fontWeight: '600', textAlign: 'left' },
  small: { fontSize: 12, lineHeight: 18, textAlign: 'left' },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 4 },
  button: { flex: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 14, fontWeight: '600' },
});
