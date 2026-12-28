import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { apiClient, type Bill, type BillCadence, type BillInput } from '../lib/api';
import { colors, spacing } from '../theme/colors';
import { money } from './BudgetCategoryRow';
import { describe, payoffLine, shortDate } from './BillRow';
import { Sheet, sheetStyles as s } from './Sheet';

interface Props {
  visible: boolean;
  /** null = add a new bill. */
  bill: Bill | null;
  onClose: () => void;
  onSaved: () => void;
}

const CADENCES: { value: BillCadence; label: string }[] = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'annual', label: 'Yearly' },
];

const SPLITS = [0, 0.5, 1 / 3, 0.25];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The k-th due date after `iso` (k = 0 is `iso` itself), keeping the day of month. */
function stepDate(iso: string, cadence: BillCadence, k: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (cadence === 'weekly' || cadence === 'biweekly') {
    const t = new Date(Date.UTC(y!, m! - 1, d! + k * (cadence === 'weekly' ? 7 : 14)));
    return t.toISOString().slice(0, 10);
  }
  const months = cadence === 'quarterly' ? 3 : cadence === 'annual' ? 12 : 1;
  const idx = y! * 12 + (m! - 1) + k * months;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d!, last)).padStart(2, '0')}`;
}

/** "8 payments, the last due Aug 25, 2027" for a balance typed in. */
function payoffPreview(balance: number, amount: number, due: string, cadence: BillCadence): string | null {
  if (!(balance > 0) || !(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const n = Math.ceil(balance / amount - 1e-9);
  const final = Math.round((balance - (n - 1) * amount) * 100) / 100;
  const last = stepDate(due, cadence, n - 1);
  return `${n} payment${n === 1 ? '' : 's'}, the last due ${shortDate(last, true)}${final < amount ? ` (${money(final)}, only what's left)` : ''}.`;
}

function confirm(title: string, message: string, action: string, onYes: () => void): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onYes();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onYes },
  ]);
}

/**
 * Add or edit a bill. For an existing bill it also shows where this month
 * stands and every bank charge linked to it, so a wrong match can be undone.
 */
export function BillSheet({ visible, bill, onClose, onSaved }: Props) {
  const isNew = !bill;
  const [name, setName] = useState('');
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [varies, setVaries] = useState(false);
  const [cadence, setCadence] = useState<BillCadence>('monthly');
  const [due, setDue] = useState(todayIso());
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [share, setShare] = useState(0);
  const [who, setWho] = useState('');
  /** Balance left after the last payment; '' = the bill doesn't end. */
  const [balance, setBalance] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allCats, setAllCats] = useState(false);

  const cats = useQuery({ queryKey: ['categories'], queryFn: apiClient.getCategories, enabled: visible });

  useEffect(() => {
    if (!visible) return;
    setName(bill?.name ?? '');
    setMerchant(bill?.merchant ?? '');
    setAmount(bill ? String(bill.amount) : '');
    setVaries(bill?.amount_varies ?? false);
    setCadence(bill?.cadence === 'custom' ? 'monthly' : bill?.cadence ?? 'monthly');
    setDue(bill?.next_due_date ?? todayIso());
    setCategoryId(bill?.category_id ?? null);
    setShare(bill?.shared_share ?? 0);
    setWho(bill?.shared_with ?? '');
    setBalance(bill?.payoff ? String(bill.payoff.balance_left) : '');
    setError(null);
    setAllCats(false);
  }, [visible, bill]);

  const run = async (fn: () => Promise<unknown>, close = true): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onSaved();
      if (close) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const save = (): void => {
    const n = Number(amount);
    if (!name.trim()) return setError('Give the bill a name.');
    if (!Number.isFinite(n) || n < 0) return setError('Enter the amount (your best guess is fine if it varies).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return setError('Due date must look like 2027-01-01.');
    const bal = balance.trim() === '' ? null : Number(balance.replace(/[$,]/g, ''));
    if (bal != null && (!Number.isFinite(bal) || bal < 0)) return setError('Balance left must be a number, or blank if the bill never ends.');
    // Only send the balance when it changed: the server counts payments from
    // the due date before the next one, so re-sending an unchanged value is harmless
    // but would move that starting point after a missed payment.
    const balanceChanged = bal !== (bill?.payoff ? bill.payoff.balance_left : null);
    const input: Omit<BillInput, 'category_id'> = {
      name: name.trim(),
      merchant: merchant.trim() || null,
      amount: n,
      amount_varies: varies,
      cadence,
      next_due_date: due,
      shared_share: share,
      shared_with: share > 0 ? who.trim() || null : null,
      ...(balanceChanged ? { payoff_balance: bal } : {}),
    };
    if (!bill) {
      void run(() => apiClient.addBill({ ...input, category_id: categoryId }));
    } else {
      void run(() =>
        apiClient.updateBill(bill.id, {
          ...input,
          ...(categoryId && categoryId !== bill.category_id ? { category_id: categoryId } : {}),
        }),
      );
    }
  };

  const spendCats = (cats.data?.categories ?? [])
    .filter((c) => !c.is_income && (!c.hidden || c.id === categoryId))
    .filter((c) => allCats || c.group_name === 'Bills' || c.id === categoryId)
    .sort((a, b) => Number(b.group_name === 'Bills') - Number(a.group_name === 'Bills') || a.name.localeCompare(b.name));
  const thisOcc = bill?.occurrences.find((o) => o.status !== 'paid') ?? bill?.occurrences[0];
  const balNum = Number(balance.replace(/[$,]/g, ''));
  const balanceEdited = balance.trim() !== '' && (!bill?.payoff || balNum !== bill.payoff.balance_left);
  const preview = balanceEdited ? payoffPreview(balNum, Number(amount), due, cadence) : null;
  const payoff = bill ? payoffLine(bill) : null;

  return (
    <Sheet visible={visible} onClose={onClose} eyebrow={isNew ? 'NEW BILL' : 'BILL'} title={bill ? bill.name : 'Add a bill'}>
      {bill ? (
        <View style={[s.field, { gap: spacing.sm }]}>
          <Text style={s.label}>WHERE IT STANDS</Text>
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{describe(bill, thisOcc)}</Text>
          <Text style={s.hint}>
            Expected {bill.amount_varies ? 'about ' : ''}
            {money(bill.expected_amount)}
            {bill.shared_share > 0 ? ` · your share ${money(bill.your_share)}` : ''}
            {bill.amount_varies ? ' (from the last few charges)' : ''}
          </Text>
          {payoff ? (
            <Text style={{ color: bill.payoff!.paid_off ? colors.positive : colors.text, fontSize: 14, fontWeight: '600' }}>
              {payoff}
              {!bill.payoff!.paid_off && bill.payoff!.final_payment != null && bill.payoff!.final_payment < bill.expected_amount
                ? ` · last one ${money(bill.payoff!.final_payment)}`
                : ''}
            </Text>
          ) : null}
          {bill.active && thisOcc && thisOcc.status !== 'paid' ? (
            <Pressable
              onPress={() => void run(() => apiClient.markBillPaid(bill.id, todayIso(), bill.expected_amount), false)}
              style={s.secondaryBtn}
              disabled={busy}
            >
              <Ionicons name="checkmark" size={16} color={colors.positive} />
              <Text style={s.secondaryText}>Mark paid by hand (cash, unlinked card)</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {bill && bill.payments.length ? (
        <View style={s.field}>
          <Text style={s.label}>PAYMENTS</Text>
          <Text style={s.hint}>Bank charges are linked automatically after each sync. If one isn't this bill, unlink it.</Text>
          {bill.payments.map((p) => (
            <View
              key={p.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderBottomColor: colors.borderSubtle,
                opacity: p.ignored ? 0.5 : 1,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: 13 }}>
                  {shortDate(p.paid_at, true)} · {money(p.amount)}
                  {p.ignored ? ' · unlinked' : p.extra ? ' · extra charge' : ''}
                </Text>
                <Text style={s.hint} numberOfLines={1}>
                  {p.source === 'manual' && !p.transaction_id ? 'Marked paid by hand' : p.description ?? 'Bank charge'}
                  {p.covers_due_date && !p.ignored ? ` · for the ${shortDate(p.covers_due_date)} bill` : ''}
                </Text>
              </View>
              {p.source === 'manual' && !p.transaction_id ? (
                <Pressable
                  hitSlop={6}
                  onPress={() =>
                    confirm('Delete this payment?', 'The bill will show as unpaid for that date again.', 'Delete', () =>
                      void run(() => apiClient.deleteBillPayment(bill.id, p.id), false),
                    )
                  }
                >
                  <Text style={{ color: colors.negative, fontSize: 12, fontWeight: '600' }}>Delete</Text>
                </Pressable>
              ) : (
                <Pressable hitSlop={6} onPress={() => void run(() => apiClient.setBillPaymentIgnored(bill.id, p.id, !p.ignored), false)}>
                  <Text style={{ color: p.ignored ? colors.accent : colors.textMuted, fontSize: 12, fontWeight: '600' }}>
                    {p.ignored ? 'Link again' : 'Not this bill'}
                  </Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      ) : null}

      <View style={s.field}>
        <Text style={s.label}>NAME</Text>
        <TextInput value={name} onChangeText={setName} placeholder="e.g. Rent" placeholderTextColor={colors.textDim} style={s.input} />
      </View>

      <View style={s.field}>
        <Text style={s.label}>SHOWS ON YOUR STATEMENT AS</Text>
        <TextInput
          value={merchant}
          onChangeText={setMerchant}
          placeholder="e.g. Wheaton Center, NETFLIX"
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          style={s.input}
        />
        <Text style={s.hint}>
          Bank charges containing this text pay the bill and are filed in its budget category. Leave blank to use whatever lands in the
          category.
        </Text>
      </View>

      <View style={s.field}>
        <Text style={s.label}>AMOUNT</Text>
        <View style={s.currencyWrap}>
          <Text style={s.currencyPrefix}>$</Text>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.textDim}
            style={s.currencyInput}
          />
        </View>
        <View style={s.toggleRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.toggleTitle}>Amount changes each time</Text>
            <Text style={s.toggleDesc}>For utilities or rent with fees: any amount counts, and the budget uses recent charges.</Text>
          </View>
          <Switch value={varies} onValueChange={setVaries} />
        </View>
      </View>

      <View style={s.field}>
        <Text style={s.label}>HOW OFTEN</Text>
        <View style={s.chipRow}>
          {CADENCES.map((c) => (
            <Pressable key={c.value} onPress={() => setCadence(c.value)} style={[s.chip, cadence === c.value && s.chipActive]}>
              <Text style={[s.chipText, cadence === c.value && s.chipTextActive]}>{c.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={s.field}>
        <Text style={s.label}>NEXT DUE DATE</Text>
        <TextInput value={due} onChangeText={setDue} placeholder="YYYY-MM-DD" placeholderTextColor={colors.textDim} autoCapitalize="none" style={s.input} />
        <Text style={s.hint}>Sets the day it's due each cycle. After that it moves forward on its own as charges come in.</Text>
      </View>

      <View style={s.field}>
        <Text style={s.label}>BALANCE LEFT (OPTIONAL)</Text>
        <View style={s.currencyWrap}>
          <Text style={s.currencyPrefix}>$</Text>
          <TextInput
            value={balance}
            onChangeText={setBalance}
            keyboardType="decimal-pad"
            placeholder="Leave blank if it never ends"
            placeholderTextColor={colors.textDim}
            style={s.currencyInput}
          />
        </View>
        <Text style={s.hint}>
          For a bill that ends, like a store-card plan or a loan: what you still owe after the last payment. Each payment after that
          lowers it once, the last payment is only what's left, and the bill stops at zero.
          {preview ? ` That's ${preview}` : ''}
        </Text>
      </View>

      <View style={s.field}>
        <Text style={s.label}>BUDGET CATEGORY</Text>
        <View style={s.chipRow}>
          {isNew ? (
            <Pressable onPress={() => setCategoryId(null)} style={[s.chip, categoryId === null && s.chipActive]}>
              <Text style={[s.chipText, categoryId === null && s.chipTextActive]}>New: {name.trim() || 'named after the bill'}</Text>
            </Pressable>
          ) : null}
          {spendCats.map((c) => (
            <Pressable key={c.id} onPress={() => setCategoryId(c.id)} style={[s.chip, categoryId === c.id && s.chipActive]}>
              <Text style={[s.chipText, categoryId === c.id && s.chipTextActive]}>{c.name}</Text>
            </Pressable>
          ))}
          {!allCats ? (
            <Pressable onPress={() => setAllCats(true)} style={s.chip}>
              <Text style={[s.chipText, { color: colors.accent }]}>Other categories…</Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={s.hint}>Several bills can share a category (rent and electric in "Rent + utilities").</Text>
      </View>

      <View style={s.field}>
        <Text style={s.label}>SPLIT</Text>
        <View style={s.chipRow}>
          {SPLITS.map((v) => (
            <Pressable key={v} onPress={() => setShare(v)} style={[s.chip, Math.abs(share - v) < 0.001 && s.chipActive]}>
              <Text style={[s.chipText, Math.abs(share - v) < 0.001 && s.chipTextActive]}>
                {v === 0 ? 'Not split' : `They pay ${Math.round(v * 100)}%`}
              </Text>
            </Pressable>
          ))}
        </View>
        {share > 0 ? (
          <>
            <TextInput value={who} onChangeText={setWho} placeholder="Who? (e.g. Madeline)" placeholderTextColor={colors.textDim} style={[s.input, { marginTop: 6 }]} />
            <Text style={s.hint}>
              The budget plans only your part. File their payment back to you in the same category so it counts against the bill.
            </Text>
          </>
        ) : null}
      </View>

      {error ? (
        <View style={s.errorBox}>
          <Ionicons name="alert-circle-outline" size={14} color={colors.negative} />
          <Text style={s.errorText}>{error}</Text>
        </View>
      ) : null}

      <Pressable onPress={save} disabled={busy} style={s.primaryBtn}>
        {busy ? <ActivityIndicator color={colors.bg} /> : <Text style={s.primaryText}>{isNew ? 'Add bill' : 'Save changes'}</Text>}
      </Pressable>

      {bill ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Pressable onPress={() => void run(() => apiClient.updateBill(bill.id, { active: !bill.active }))} style={[s.secondaryBtn, { flex: 1 }]}>
            <Ionicons name={bill.active ? 'pause-outline' : 'play-outline'} size={16} color={colors.text} />
            <Text style={s.secondaryText}>{bill.active ? 'Pause' : 'Resume'}</Text>
          </Pressable>
          <Pressable
            onPress={() =>
              confirm(`Delete ${bill.name}?`, 'Its category and transactions stay. Only the bill and its payment links are removed.', 'Delete', () =>
                void run(() => apiClient.deleteBill(bill.id)),
              )
            }
            style={[s.secondaryBtn, { flex: 1 }]}
          >
            <Ionicons name="trash-outline" size={16} color={colors.negative} />
            <Text style={s.dangerText}>Delete</Text>
          </Pressable>
        </View>
      ) : null}
    </Sheet>
  );
}
