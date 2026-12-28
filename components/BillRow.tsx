import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Bill, BillOccurrence, BillStatus } from '../lib/api';
import { money } from './BudgetCategoryRow';
import { colors, radius, spacing, type } from '../theme/colors';

interface Props {
  bill: Bill;
  /** The due date this row is about. Omit for a bill with nothing due this month. */
  occurrence?: BillOccurrence;
  onPress: (bill: Bill) => void;
}

export const CADENCE_LABEL: Record<string, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Yearly',
  custom: 'Monthly',
};

export function shortDate(iso: string, withYear = false): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

function daysFromToday(iso: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(`${iso}T00:00:00`).getTime() - today.getTime()) / 86_400_000);
}

const STATUS: Record<BillStatus, { icon: keyof typeof Ionicons.glyphMap; color: string; label: string }> = {
  paid: { icon: 'checkmark-circle', color: colors.positive, label: 'Paid' },
  due: { icon: 'time-outline', color: colors.warning, label: 'Due' },
  late: { icon: 'alert-circle', color: colors.negative, label: 'Not seen' },
  due_soon: { icon: 'time-outline', color: colors.warning, label: 'Soon' },
  upcoming: { icon: 'ellipse-outline', color: colors.textDim, label: '' },
};

/** "$2,520 left · 8 payments · paid off Aug 25, 2027", or "Paid off Aug 25, 2027". */
export function payoffLine(bill: Bill): string | null {
  const p = bill.payoff;
  if (!p) return null;
  if (p.paid_off) return `Paid off${p.payoff_date ? ` ${shortDate(p.payoff_date, true)}` : ''}`;
  const parts = [`${money(p.balance_left)} left`];
  if (p.payments_left != null) parts.push(`${p.payments_left} payment${p.payments_left === 1 ? '' : 's'}`);
  if (p.payoff_date) parts.push(`paid off ${shortDate(p.payoff_date, true)}`);
  return parts.join(' · ');
}

/** One line describing where a bill stands, in plain words. */
export function describe(bill: Bill, o?: BillOccurrence): string {
  if (!o) {
    if (!bill.active) return 'Paused';
    if (bill.payoff?.paid_off) return payoffLine(bill)!;
    if (!bill.next_due_date) return 'No due date yet — tap to set one';
    const paid = bill.last_payment && !bill.last_payment.ignored ? ` · last paid ${shortDate(bill.last_payment.paid_at, true)}` : '';
    return `Next due ${shortDate(bill.next_due_date, true)}${paid}`;
  }
  switch (o.status) {
    case 'paid': {
      const when = o.paid_date ? shortDate(o.paid_date) : shortDate(o.due_date);
      if (o.paid_manually) return `Marked paid ${when}`;
      if (o.due_date === bill.payoff?.payoff_date && bill.payoff.paid_off) return `Final payment ${when} · paid off`;
      const from = o.paid_account ? ` from ${o.paid_account.replace(/\s*\(\d+\)$/, '')}` : '';
      const split = bill.shared_share > 0 && o.paid_amount != null ? ` · ${money(o.paid_amount)} charged` : '';
      return `Paid ${when}${from}${split}`;
    }
    case 'due':
      return `Due ${shortDate(o.due_date)} — not charged yet. Banks often post a day or two late.`;
    case 'late':
      return `Due ${shortDate(o.due_date)} — no matching charge found. Paid another way? Tap to mark it paid.`;
    case 'due_soon': {
      const d = daysFromToday(o.due_date);
      return `Due ${shortDate(o.due_date)} · ${d <= 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`}`;
    }
    default:
      return `Due ${shortDate(o.due_date)}`;
  }
}

export function BillRow({ bill, occurrence, onPress }: Props) {
  const st = occurrence ? STATUS[occurrence.status] : null;
  const shown = occurrence?.status === 'paid' ? occurrence.paid_share ?? occurrence.expected : occurrence?.expected ?? bill.your_share;
  const approx = bill.amount_varies && occurrence?.status !== 'paid';
  const split = bill.shared_share > 0;
  const payoff = payoffLine(bill);

  return (
    <Pressable
      onPress={() => onPress(bill)}
      style={({ pressed }) => [styles.row, !bill.active && styles.inactive, pressed && { opacity: 0.75 }]}
      accessibilityRole="button"
      accessibilityLabel={`${bill.name}, ${money(shown)}. ${describe(bill, occurrence)}`}
    >
      <Ionicons name={st?.icon ?? 'calendar-outline'} size={20} color={st?.color ?? colors.textDim} />
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={styles.name} numberOfLines={1}>
            {bill.name}
          </Text>
          <Text style={[styles.amount, occurrence?.status === 'paid' && { color: colors.textMuted }]}>
            {approx ? '~' : ''}
            {money(shown)}
          </Text>
        </View>
        <Text style={[styles.sub, occurrence?.status === 'late' && { color: colors.negative }]}>
          {describe(bill, occurrence)}
        </Text>
        <Text style={styles.meta}>
          {CADENCE_LABEL[bill.cadence]}
          {split ? ` · your ${Math.round((1 - bill.shared_share) * 100)}% of ${approx ? '~' : ''}${money(bill.expected_amount)}${bill.shared_with ? `, ${bill.shared_with} pays the rest` : ''}` : ''}
          {bill.amount_varies && !split ? ' · amount varies' : ''}
          {bill.category_name && bill.category_name !== bill.name ? ` · ${bill.category_name}` : ''}
        </Text>
        {payoff && !bill.payoff?.paid_off ? <Text style={styles.payoff}>{payoff}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    backgroundColor: colors.bgCard,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  inactive: { opacity: 0.55 },
  body: { flex: 1, gap: 3 },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  name: { ...type.heading, fontSize: 15, color: colors.text, flex: 1 },
  amount: { ...type.heading, fontSize: 15, color: colors.text, fontVariant: ['tabular-nums' as const] },
  sub: { ...type.caption, fontSize: 12, color: colors.textMuted, lineHeight: 17 },
  meta: { ...type.micro, fontSize: 10, color: colors.textDim },
  payoff: { ...type.micro, fontSize: 11, color: colors.textMuted, fontVariant: ['tabular-nums' as const] },
});
