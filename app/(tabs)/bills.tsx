import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ScreenHeader, type HeaderAction } from '../../components/ScreenHeader';
import { BillRow } from '../../components/BillRow';
import { BillSheet } from '../../components/BillSheet';
import { money } from '../../components/BudgetCategoryRow';
import { DetectBillsModal } from '../../components/DetectBillsModal';
import { AddAnnualFeesModal } from '../../components/AddAnnualFeesModal';
import { apiClient, type Bill, type BillOccurrence, type BillsMonth } from '../../lib/api';
import { colors, radius, spacing, type } from '../../theme/colors';

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthName(month: string, opts: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
}

type Item = { bill: Bill; occ: BillOccurrence };

const ORDER = { late: 0, due: 1, due_soon: 2, upcoming: 3, paid: 4 } as const;

/**
 * Bills for one month. Each bill is matched to the real bank charges that pay
 * it (after every SimpleFIN sync), so "paid" means a charge actually came
 * through; nothing needs ticking off by hand.
 */
export default function BillsScreen() {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(currentMonth());
  const [editing, setEditing] = useState<Bill | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [detectOpen, setDetectOpen] = useState(false);
  const [annualFeesOpen, setAnnualFeesOpen] = useState(false);

  const q = useQuery<BillsMonth>({ queryKey: ['bills', month], queryFn: () => apiClient.getBills(month) });
  const refetch = q.refetch;
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  const refreshAll = (): void => {
    for (const k of ['bills', 'budget', 'overview', 'categories']) void queryClient.invalidateQueries({ queryKey: [k] });
  };
  const open = (bill: Bill | null): void => {
    setEditing(bill);
    setSheetOpen(true);
  };

  const data = q.data;
  const active = data?.bills.filter((b) => b.active) ?? [];
  const items: Item[] = active.flatMap((bill) => bill.occurrences.map((occ) => ({ bill, occ })));
  const toCome = items.filter((i) => i.occ.status !== 'paid').sort((a, b) => ORDER[a.occ.status] - ORDER[b.occ.status] || a.occ.due_date.localeCompare(b.occ.due_date));
  const paid = items.filter((i) => i.occ.status === 'paid').sort((a, b) => a.occ.due_date.localeCompare(b.occ.due_date));
  const notThisMonth = active.filter((b) => !b.occurrences.length && !b.payoff?.paid_off).sort((a, b) => (a.next_due_date ?? '9').localeCompare(b.next_due_date ?? '9'));
  const paidOff = active.filter((b) => !b.occurrences.length && b.payoff?.paid_off);
  const paused = data?.bills.filter((b) => !b.active) ?? [];
  // Keep the sheet in sync with fresh data after an edit.
  const sheetBill = editing ? data?.bills.find((b) => b.id === editing.id) ?? editing : null;

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScreenHeader
        eyebrow="BILLS"
        title="Bills"
        subtitle={monthName(month)}
        actions={[
          { icon: 'sparkles-outline', onPress: () => setDetectOpen(true), accessibilityLabel: 'Find recurring charges in your transactions' },
          { icon: 'card-outline', onPress: () => setAnnualFeesOpen(true), accessibilityLabel: 'Add credit card annual fees' },
          { icon: 'add', onPress: () => open(null), accessibilityLabel: 'Add a bill' },
        ] as HeaderAction[]}
      />

      {q.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : q.isError || !data ? (
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={32} color={colors.textMuted} />
          <Text style={styles.emptyTitle}>Couldn't load bills</Text>
          <Pressable onPress={() => void q.refetch()} style={styles.button}>
            <Text style={styles.buttonText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.accent} />}
        >
          <View style={styles.monthRow}>
            <MonthBtn label={monthName(shiftMonth(month, -1), { month: 'short' })} icon="chevron-back" onPress={() => setMonth(shiftMonth(month, -1))} />
            <MonthBtn label="This Month" active={month === currentMonth()} onPress={() => setMonth(currentMonth())} />
            <MonthBtn label={monthName(shiftMonth(month, 1), { month: 'short' })} iconRight="chevron-forward" onPress={() => setMonth(shiftMonth(month, 1))} />
          </View>

          {data.bills.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.emptyTitle}>No bills yet</Text>
              <Text style={styles.hint}>
                Add rent, subscriptions, insurance and utilities, or tap ✨ to find recurring charges in your bank history. Once a bill
                is set up, Ledger spots the charge that pays it after every bank sync.
              </Text>
              <Pressable onPress={() => setDetectOpen(true)} style={styles.button}>
                <Ionicons name="sparkles-outline" size={16} color={colors.bg} />
                <Text style={styles.buttonText}>Find my bills</Text>
              </Pressable>
            </View>
          ) : (
            <Summary data={data} month={month} />
          )}

          <Section title="STILL TO COME" items={toCome} onPress={open} empty={items.length ? 'Everything due this month is paid ✓' : undefined} />
          <Section title="PAID" items={paid} onPress={open} />

          {notThisMonth.length ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>NOT DUE THIS MONTH</Text>
              {notThisMonth.map((b) => (
                <BillRow key={b.id} bill={b} onPress={open} />
              ))}
            </View>
          ) : null}

          {paidOff.length ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>PAID OFF</Text>
              {paidOff.map((b) => (
                <BillRow key={b.id} bill={b} onPress={open} />
              ))}
            </View>
          ) : null}

          {paused.length ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>PAUSED</Text>
              {paused.map((b) => (
                <BillRow key={b.id} bill={b} onPress={open} />
              ))}
            </View>
          ) : null}

          {data.bills.length ? (
            <Text style={styles.footnote}>
              Amounts are your share. A bill counts as paid when a bank charge matching its statement text shows up near the due date,
              usually within a day of your next sync. Tap a bill to fix a wrong match or mark one paid by hand.
            </Text>
          ) : null}
        </ScrollView>
      )}

      <BillSheet visible={sheetOpen} bill={sheetBill} onClose={() => setSheetOpen(false)} onSaved={refreshAll} />
      <DetectBillsModal visible={detectOpen} onClose={() => setDetectOpen(false)} onImported={refreshAll} />
      <AddAnnualFeesModal visible={annualFeesOpen} onClose={() => setAnnualFeesOpen(false)} onImported={refreshAll} />
    </SafeAreaView>
  );
}

function Summary({ data, month }: { data: BillsMonth; month: string }) {
  const t = data.totals;
  const pct = t.due > 0 ? Math.min(1, t.paid / t.due) : 0;
  const isPast = month < data.today.slice(0, 7);
  return (
    <View style={styles.card}>
      <Text style={styles.label}>{isPast ? `${monthName(month, { month: 'long' }).toUpperCase()} BILLS` : 'STILL TO PAY THIS MONTH'}</Text>
      <Text style={styles.big}>{money(isPast ? t.due : t.remaining)}</Text>
      <Text style={styles.hint}>
        {isPast
          ? `${money(t.paid)} paid of ${money(t.due)} due`
          : `${money(t.paid)} paid of ${money(t.due)} due in ${monthName(month, { month: 'long' })}${t.remaining_count ? ` · ${t.remaining_count} bill${t.remaining_count === 1 ? '' : 's'} left` : ''}`}
      </Text>
      <View style={styles.bar}>
        <View style={[styles.barFill, { width: `${pct * 100}%` }]} />
      </View>
      {t.late_count ? (
        <Text style={[styles.hint, { color: colors.negative }]}>
          {t.late_count} bill{t.late_count === 1 ? '' : 's'} past due with no matching charge. Check below.
        </Text>
      ) : null}
      {data.reimbursements.map((r) => (
        <Text key={r.category_id} style={styles.hint}>
          {r.from ?? 'Someone'} paid you back {money(r.amount)} toward shared bills this month.
        </Text>
      ))}
      <Text style={styles.subtle}>All bills average {money(t.monthly_equivalent)}/mo for your share, yearly ones included.</Text>
    </View>
  );
}

function Section({ title, items, onPress, empty }: { title: string; items: Item[]; onPress: (b: Bill) => void; empty?: string }) {
  if (!items.length && !empty) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {items.length ? (
        items.map((i) => <BillRow key={`${i.bill.id}-${i.occ.due_date}`} bill={i.bill} occurrence={i.occ} onPress={onPress} />)
      ) : (
        <Text style={styles.hint}>{empty}</Text>
      )}
    </View>
  );
}

function MonthBtn({
  label,
  onPress,
  active,
  icon,
  iconRight,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  iconRight?: keyof typeof Ionicons.glyphMap;
}) {
  return (
    <Pressable onPress={onPress} disabled={active} style={({ pressed }) => [styles.monthBtn, active && styles.monthBtnActive, pressed && { opacity: 0.6 }]}>
      {icon ? <Ionicons name={icon} size={16} color={colors.text} /> : null}
      <Text style={[styles.monthBtnText, active && { color: colors.bg }]}>{label}</Text>
      {iconRight ? <Ionicons name={iconRight} size={16} color={colors.text} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  content: { paddingHorizontal: spacing.xl, paddingBottom: spacing.xxl, gap: spacing.md, maxWidth: 760, width: '100%', alignSelf: 'center' },
  monthRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  monthBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.bgCard,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingVertical: spacing.sm,
  },
  monthBtnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  monthBtnText: { ...type.micro, color: colors.text, fontWeight: '600', fontSize: 11 },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.xs,
  },
  label: { ...type.micro, color: colors.textMuted, letterSpacing: 0.8 },
  big: { ...type.display, fontSize: 32, color: colors.text, fontVariant: ['tabular-nums' as const] },
  hint: { ...type.caption, color: colors.textMuted, lineHeight: 18 },
  subtle: { ...type.micro, color: colors.textDim, marginTop: spacing.xs },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.bgElevated, overflow: 'hidden', marginVertical: spacing.xs },
  barFill: { height: '100%', backgroundColor: colors.positive, borderRadius: 3 },
  section: { gap: spacing.sm },
  sectionTitle: { ...type.micro, color: colors.textMuted, letterSpacing: 0.8, marginTop: spacing.sm },
  emptyTitle: { ...type.title, color: colors.text },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    marginTop: spacing.sm,
  },
  buttonText: { ...type.heading, fontSize: 14, color: colors.bg },
  footnote: { ...type.micro, color: colors.textDim, lineHeight: 15, marginTop: spacing.md },
});
