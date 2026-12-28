// Track record: every trade idea the brief produced, followed forward against
// real prices with the backtest's own rules, and the bar those results must
// clear before trading on them is worth considering. Nothing here trades.

import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { apiClient, type PaperGroupStats, type PaperIdea } from '../lib/api';
import { formatPrice, formatRelativeTime } from '../lib/format';
import { colors, radius, spacing, type } from '../theme/colors';

const HORIZON: Record<PaperIdea['horizon'], string> = { intraday: 'Day trade', short_term: 'Swing', medium_term: 'Position' };

const pct = (x: number | null | undefined): string => (x == null ? '—' : `${Math.round(x * 100)}%`);
const r2 = (x: number | null | undefined): string => (x == null ? '—' : `${x >= 0 ? '+' : ''}${x.toFixed(2)}R`);

/** Plain-English status of a paper idea, with a color. */
export function paperStatus(i: Pick<PaperIdea, 'status' | 'outcome' | 'result_r' | 'order_type'>): { text: string; color: string } {
  if (i.status === 'open_order') {
    return { text: i.order_type === 'limit' ? 'Waiting for the pullback' : i.order_type === 'stop' ? 'Waiting for the breakout' : 'Entering', color: colors.textMuted };
  }
  if (i.status === 'not_filled') return { text: 'Never entered (price didn’t reach the entry)', color: colors.textDim };
  if (i.status === 'filled') return { text: 'In the trade', color: colors.accent };
  const r = i.result_r ?? 0;
  if (i.outcome === 'target') return { text: `Hit target 1 · ${r2(r)}`, color: colors.positive };
  if (i.outcome === 'stop') return { text: `Stopped out · ${r2(r)}`, color: colors.negative };
  return { text: `Ran out of time · ${r2(r)}`, color: r >= 0 ? colors.positive : colors.negative };
}

type Filter = 'picked' | 'passed' | 'open' | 'closed';

export function PaperLog() {
  const summaryQ = useQuery({ queryKey: ['ideas', 'summary'], queryFn: apiClient.getPaperSummary, staleTime: 60_000 });
  const ideasQ = useQuery({ queryKey: ['ideas', 'list'], queryFn: () => apiClient.getPaperIdeas({ limit: 300 }), staleTime: 60_000 });
  const [filter, setFilter] = useState<Filter>('picked');
  const s = summaryQ.data?.summary;
  const ideas = ideasQ.data?.ideas ?? [];
  const shown = ideas.filter((i) =>
    filter === 'picked' ? i.picked : filter === 'passed' ? !i.picked : filter === 'open' ? i.status === 'open_order' || i.status === 'filled' : i.status === 'closed',
  );
  const refreshing = summaryQ.isRefetching || ideasQ.isRefetching;

  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void summaryQ.refetch(); void ideasQ.refetch(); }} tintColor={colors.accent} />}
    >
      {summaryQ.isLoading ? <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} /> : null}
      {summaryQ.error ? <Text style={styles.error}>{(summaryQ.error as Error).message}</Text> : null}

      {s ? (
        <>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Ready to trade on these?</Text>
              <View style={[styles.badge, { borderColor: s.readiness.ready ? colors.positive : colors.warning }]}>
                <Text style={[styles.badgeText, { color: s.readiness.ready ? colors.positive : colors.warning }]}>
                  {s.readiness.ready ? 'PASSED' : 'NOT YET'}
                </Text>
              </View>
            </View>
            <Text style={styles.body}>
              Every idea from the brief is followed against real prices with the same rules as the backtest: realistic fills, stop
              checked before target, nothing counted from before the idea existed. Ideas it passed on are followed too, so we can see
              whether its judgment adds anything.
            </Text>
            {s.readiness.checks.map((c) => (
              <View key={c.id} style={styles.check}>
                <Ionicons name={c.passed ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={c.passed ? colors.positive : colors.textDim} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemTitle}>{c.label}</Text>
                  <Text style={styles.meta}>{c.detail}</Text>
                  {c.progress != null && !c.passed ? (
                    <View style={styles.bar}>
                      <View style={[styles.barFill, { width: `${Math.round(c.progress * 100)}%` }]} />
                    </View>
                  ) : null}
                </View>
              </View>
            ))}
            <Text style={styles.footnote}>
              Passing means the ideas have held up on paper, not that they will keep working. Trading stays off until you turn it on.
            </Text>
          </Card>

          <Card>
            <Text style={styles.cardTitle}>Recommended vs passed on</Text>
            <StatsTable rows={[['Recommended', s.picked], ['Passed on', s.passed]]} />
          </Card>

          <Card>
            <Text style={styles.cardTitle}>By time frame (recommended)</Text>
            <StatsTable rows={(['intraday', 'short_term', 'medium_term'] as const).map((h) => [HORIZON[h], s.by_horizon[h]])} />
          </Card>

          <Card>
            <Text style={styles.cardTitle}>Were the odds right?</Text>
            {s.calibration.length === 0 ? (
              <Text style={styles.body}>Shows once recommended ideas finish: what Claude said the odds were vs how often target 1 was hit.</Text>
            ) : (
              <>
                <View style={styles.tr}>
                  <Text style={[styles.th, { flex: 1.4, textAlign: 'left' }]}>Claude said</Text>
                  <Text style={styles.th}>Ideas</Text>
                  <Text style={styles.th}>Avg odds</Text>
                  <Text style={styles.th}>Happened</Text>
                </View>
                {s.calibration.map((b) => (
                  <View key={b.label} style={styles.tr}>
                    <Text style={[styles.td, { flex: 1.4, textAlign: 'left' }]}>{b.label}</Text>
                    <Text style={styles.td}>{b.n}</Text>
                    <Text style={styles.td}>{pct(b.predicted)}</Text>
                    <Text style={[styles.td, { color: Math.abs(b.actual - b.predicted) <= 0.1 ? colors.positive : colors.warning }]}>{pct(b.actual)}</Text>
                  </View>
                ))}
              </>
            )}
            {s.brier.n ? (
              <Text style={styles.meta}>
                Probability error over {s.brier.n} ideas (lower is better): Claude {s.brier.claude?.toFixed(3)} · backtest alone{' '}
                {s.brier.backtest?.toFixed(3)}
              </Text>
            ) : null}
          </Card>
        </>
      ) : null}

      <View style={styles.chips}>
        {(
          [
            ['picked', 'Recommended'],
            ['passed', 'Passed on'],
            ['open', 'Open'],
            ['closed', 'Finished'],
          ] as Array<[Filter, string]>
        ).map(([f, label]) => (
          <Pressable key={f} onPress={() => setFilter(f)} style={[styles.chip, filter === f && styles.chipActive]}>
            <Text style={[styles.chipText, filter === f && styles.chipTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {ideasQ.isLoading ? <ActivityIndicator color={colors.accent} /> : null}
      {!ideasQ.isLoading && shown.length === 0 ? (
        <Text style={styles.body}>
          {ideas.length === 0 ? 'No ideas logged yet. Each AI brief adds its ideas (and the setups it passed on) here.' : 'Nothing in this view.'}
        </Text>
      ) : null}
      {shown.map((i) => (
        <IdeaRow key={i.id} i={i} />
      ))}
    </ScrollView>
  );
}

function StatsTable({ rows }: { rows: Array<[string, PaperGroupStats]> }) {
  return (
    <View>
      <View style={styles.tr}>
        <Text style={[styles.th, { flex: 1.4, textAlign: 'left' }]} />
        <Text style={styles.th}>Finished</Text>
        <Text style={styles.th}>Hit T1</Text>
        <Text style={styles.th}>Backtest said</Text>
        <Text style={styles.th}>Avg R</Text>
        <Text style={styles.th}>Total R</Text>
      </View>
      {rows.map(([label, g]) => (
        <View key={label} style={styles.tr}>
          <Text style={[styles.td, { flex: 1.4, textAlign: 'left' }]}>
            {label}
            {g.open ? <Text style={styles.meta}> · {g.open} open</Text> : null}
          </Text>
          <Text style={styles.td}>{g.closed}</Text>
          <Text style={styles.td}>{pct(g.win_rate)}</Text>
          <Text style={styles.td}>{pct(g.predicted_win_rate)}</Text>
          <Text style={[styles.td, g.avg_r != null && { color: g.avg_r >= 0 ? colors.positive : colors.negative }]}>{r2(g.avg_r)}</Text>
          <Text style={[styles.td, g.closed > 0 && { color: g.total_r >= 0 ? colors.positive : colors.negative }]}>{g.closed ? r2(g.total_r) : '—'}</Text>
        </View>
      ))}
    </View>
  );
}

function IdeaRow({ i }: { i: PaperIdea }) {
  const [open, setOpen] = useState(false);
  const st = paperStatus(i);
  const long = i.direction === 'long';
  return (
    <Pressable onPress={() => setOpen((x) => !x)} style={styles.idea}>
      <View style={styles.rowBetween}>
        <View style={styles.rowGap}>
          <Text style={styles.sym}>{i.symbol}</Text>
          <Text style={[styles.badgeText, { color: long ? colors.positive : colors.negative }]}>{long ? 'LONG' : 'SHORT'}</Text>
          <Text style={styles.meta}>
            {HORIZON[i.horizon]} · {i.setup_label}
          </Text>
          {!i.picked ? <Text style={styles.tag}>PASSED</Text> : null}
        </View>
        <Text style={styles.meta}>{formatRelativeTime(Date.parse(i.created_at))}</Text>
      </View>
      <View style={styles.rowBetween}>
        <Text style={[styles.status, { color: st.color }]}>{st.text}</Text>
        <Text style={styles.meta}>
          {i.picked ? `Claude ${pct(i.probability)} · ` : ''}backtest {pct(i.base_probability)}
        </Text>
      </View>
      {open ? (
        <View style={{ gap: 4, marginTop: 4 }}>
          <Text style={styles.meta}>
            {i.order_type === 'market' ? 'Enter at market' : `${i.order_type === 'limit' ? 'Limit' : 'Stop'} order at ${formatPrice(i.order_price)}`} (price then{' '}
            {formatPrice(i.price_at_creation)}) · stop {formatPrice(i.stop_price)} · target {formatPrice(i.target_price)}
          </Text>
          {i.fill_price != null ? (
            <Text style={styles.meta}>
              Filled {formatPrice(i.fill_price)}
              {i.exit_price != null ? ` → exited ${formatPrice(i.exit_price)} (${i.result_pct != null ? `${i.result_pct >= 0 ? '+' : ''}${i.result_pct.toFixed(1)}%` : ''})` : ''}
            </Text>
          ) : null}
          <Text style={styles.meta}>
            Backtest: {i.bt_n} past setups, conservative {pct(i.bt_win_rate_lower)}, avg {r2(i.bt_avg_r)}
          </Text>
          {i.thesis ? <Text style={styles.body}>{i.thesis}</Text> : null}
          {i.catalyst ? <Text style={styles.body}><Text style={styles.itemTitle}>Catalyst: </Text>{i.catalyst}</Text> : null}
          {i.risks ? <Text style={styles.body}><Text style={styles.itemTitle}>Risks: </Text>{i.risks}</Text> : null}
          {i.holding_note ? <Text style={styles.body}><Text style={styles.itemTitle}>Your position: </Text>{i.holding_note}</Text> : null}
          {i.pass_reason ? <Text style={styles.body}><Text style={styles.itemTitle}>Why it passed: </Text>{i.pass_reason}</Text> : null}
          {i.event_risk ? <Text style={[styles.meta, { color: colors.warning }]}>{i.event_risk}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: 120, gap: spacing.md, maxWidth: 900, width: '100%', alignSelf: 'center' },
  card: { backgroundColor: colors.bgCard, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderSubtle, padding: spacing.lg, gap: spacing.sm },
  cardTitle: { ...type.heading, color: colors.text },
  body: { ...type.body, fontSize: 14, lineHeight: 21, color: colors.textMuted },
  meta: { ...type.caption, color: colors.textDim, fontSize: 12 },
  error: { ...type.caption, color: colors.negative },
  footnote: { ...type.caption, color: colors.textDim, fontSize: 11, lineHeight: 16 },
  itemTitle: { ...type.caption, color: colors.text, fontWeight: '600' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  badge: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 },
  badgeText: { ...type.micro, fontSize: 10, fontWeight: '700' },
  check: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', paddingVertical: 4 },
  bar: { height: 4, backgroundColor: colors.bgElevated, borderRadius: 2, marginTop: 4, overflow: 'hidden' },
  barFill: { height: 4, backgroundColor: colors.accent },
  tr: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle, alignItems: 'center' },
  th: { ...type.micro, fontSize: 10, color: colors.textDim, flex: 1, textAlign: 'right' },
  td: { ...type.caption, fontSize: 13, color: colors.text, flex: 1, textAlign: 'right' },
  chips: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.text, borderColor: colors.text },
  chipText: { ...type.caption, color: colors.textMuted, fontSize: 12 },
  chipTextActive: { color: colors.bg },
  idea: { backgroundColor: colors.bgCard, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderSubtle, padding: spacing.md, gap: 4 },
  sym: { ...type.heading, fontSize: 15, color: colors.text },
  status: { ...type.caption, fontSize: 13, fontWeight: '600' },
  tag: { ...type.micro, fontSize: 10, color: colors.textDim, borderWidth: 1, borderColor: colors.border, borderRadius: 4, paddingHorizontal: 5 },
});
