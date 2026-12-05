/* design-system: S22 급여 마감 2단계 주휴수당(시안 O3). 맨 위 회색 안내 "주휴수당 n명 · 합계" + [모두 더하기],
 * 펼친 명세의 주휴 줄(칩 확인 전·더함·고침·다시 확인) + 주별 내역 + [주휴수당 n원 더하기], 연필로 금액 고치기 시트. */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import type { WeeklyRestEstimateView } from '../../payroll/weeklyRest';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { TitledSheet } from '../ui/TitledSheet';
import { amountText, parseAmount, won } from '../daily-labor/format';
import { Notice, type RowNotice } from './GapRows';
import { Chip, GrayNote, NoteBox } from './parts';

export type WeeklyRestViewV2 = WeeklyRestEstimateView & { stale: boolean };

export interface WeeklyRestBannerProps {
  count: number;
  total: number;
  staleCount: number;
  busy: boolean;
  /** '모두 더하기' 결과 줄 */
  result: readonly RowNotice[];
  failed: boolean;
  onAddAll: () => void;
  onRetry: () => void;
}

export function WeeklyRestBanner({ count, total, staleCount, busy, result, failed, onAddAll, onRetry }: WeeklyRestBannerProps) {
  if (!failed && count === 0 && result.length === 0) return null;
  return (
    <View style={s.banner}>
      {failed && <GrayNote text="주휴수당을 불러오지 못했어요" action="다시 불러오기" onAction={onRetry} />}
      {!failed && count > 0 && (
        <NoteBox title={`주휴수당 ${count}명 · ${total.toLocaleString('ko-KR')}원`}
          body={staleCount > 0 ? '근무가 바뀐 사람이 있어요. 다시 더해 주세요.' : '아직 명세에 더하지 않았어요.'}
          action={{ label: '모두 더하기', onPress: onAddAll, busy }} />
      )}
      {result.map(notice => <Notice key={notice.text} notice={notice} />)}
    </View>
  );
}

/** 칩: 더한 뒤 근무가 바뀌면 '다시 확인', 고친 금액이면 '고침', 더했으면 '더함', 아니면 '확인 전'. */
export function weeklyRestChip(view: WeeklyRestViewV2): { label: string; tone: 'gray' | 'ok' | 'edit' } {
  if (view.stale) return { label: '다시 확인', tone: 'gray' };
  if (!view.confirmed) return { label: '확인 전', tone: 'gray' };
  return view.edited ? { label: '고침', tone: 'edit' } : { label: '더함', tone: 'ok' };
}

interface WeeklyRestLinesProps {
  view: WeeklyRestViewV2;
  yearMonth: string;
  canEdit: boolean;
  /** 명세가 있어 더할 수 있는지 */
  canAdd: boolean;
  busy: boolean;
  notice?: RowNotice | null;
  onAdd: () => void;
  onEdit: () => void;
}

export function WeeklyRestLines({ view, yearMonth, canEdit, canAdd, busy, notice, onAdd, onEdit }: WeeklyRestLinesProps) {
  const chip = weeklyRestChip(view);
  const shown = view.confirmed ? view.confirmedAmount : view.total;
  // 더하기 전 금액은 명세에 들어간 금액이 아니다. '예상'을 붙이고 흐리게 보인다.
  const estimate = !view.confirmed && shown != null;
  const editable = canEdit && canAdd;
  // 주휴가 0원이 된 '다시 확인'은 더할 금액 없이 급여에 다시 넣기만 한다.
  const addLabel = view.stale && view.total <= 0 ? '급여에 다시 넣기'
    : `주휴수당 ${view.total.toLocaleString('ko-KR')}원 ${view.stale ? '다시 더하기' : '더하기'}`;
  return (
    <View>
      <Pressable disabled={!editable} onPress={onEdit} accessibilityRole={editable ? 'button' : 'text'}
        accessibilityLabel={`주휴수당 ${shown == null ? '확인 필요' : `${estimate ? '예상 ' : ''}${won(shown)}`}, ${chip.label}${editable ? ', 고치기' : ''}`}
        style={({ pressed }) => [s.line, pressed && s.pressed]}>
        <Text style={s.key}>주휴수당</Text>
        <Chip label={chip.label} tone={chip.tone} />
        <View style={s.flex} />
        {estimate && <Text style={s.estimateTag}>예상</Text>}
        <NumericText style={[s.value, estimate && s.valueEstimate]}>{shown == null ? '확인 필요' : won(shown)}</NumericText>
        {editable && <AppIcon name="pencil-outline" size={16} color={Colors.gray400} />}
      </Pressable>
      {view.weeks.length > 0 && (
        <View style={s.weeks}>
          {view.weeks.map(week => {
            const sub = week.reasonLabel ?? (week.key < `${yearMonth}-01` ? `${Number(week.key.slice(5, 7))}월에 시작한 주` : null);
            return (
              <View key={week.key} style={s.week}>
                <NumericText style={s.weekLabel}>{week.weekLabel}</NumericText>
                {!!sub && <Text style={s.weekSub} numberOfLines={2}>{sub}</Text>}
                <View style={s.flex} />
                {week.amount > 0 ? <NumericText style={s.weekValue}>{week.amount.toLocaleString('ko-KR')}</NumericText> : <Text style={s.weekNone}>없음</Text>}
              </View>
            );
          })}
        </View>
      )}
      {editable && (!view.confirmed || view.stale) && (view.total > 0 || view.stale) && (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel={addLabel} accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onAdd}
            style={({ pressed }) => [s.add, pressed && s.pressed]}>
            {busy ? <ActivityIndicator color={Colors.action} /> : <Text style={s.addText}>{addLabel}</Text>}
          </Pressable>
          <Text style={s.lab}>더하면 세전·공제·실수령이 다시 계산돼요.</Text>
        </>
      )}
      {!canEdit && <Text style={s.lab}>주휴수당은 사장님이 더해요</Text>}
      <Notice notice={notice} />
    </View>
  );
}

export interface WeeklyRestSheetTarget { name: string; payrollId: string; estimate: number; saved: number | null; confirmed: boolean; settled: boolean }

interface WeeklyRestSheetProps {
  target: WeeklyRestSheetTarget | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  /** null이면 명세에서 뺀다 */
  onSave: (amount: number | null) => void;
}

export function WeeklyRestSheet({ target, saving, error, onClose, onSave }: WeeklyRestSheetProps) {
  return (
    <TitledSheet visible={!!target} title={target ? `${target.name} 님 주휴수당` : ''} onClose={onClose}>
      {target && <WeeklyRestForm key={target.payrollId} target={target} saving={saving} error={error} onClose={onClose} onSave={onSave} />}
    </TitledSheet>
  );
}

function WeeklyRestForm({ target, saving, error, onClose, onSave }: Omit<WeeklyRestSheetProps, 'target'> & { target: WeeklyRestSheetTarget }) {
  const [value, setValue] = useState<number | null>(target.saved ?? target.estimate);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setInvalid(false); }, [value]);
  const submit = () => { if (value == null) { setInvalid(true); return; } onSave(value); };
  return (
    <View>
      <Text style={s.lead}>명세에 더할 주휴수당을 적어 주세요.</Text>
      <View style={[s.inputBox, invalid && s.inputError]}>
        <TextInput style={s.input} value={amountText(value)} onChangeText={text => setValue(parseAmount(text))} keyboardType="number-pad"
          selectTextOnFocus autoFocus accessibilityLabel="주휴수당 금액" editable={!saving} />
        <Text style={s.unit}>원</Text>
      </View>
      {invalid && <Text style={s.error}>금액을 숫자로 적어 주세요</Text>}
      <View style={s.ref}>
        <Text style={s.refText}>앱이 계산한 예상 {won(target.estimate)}</Text>
        {value !== target.estimate && <SmallAction label="예상값으로 되돌리기" disabled={saving} onPress={() => setValue(target.estimate)} />}
      </View>
      {target.confirmed && <SmallAction label="명세에서 빼기" disabled={saving} onPress={() => onSave(null)} />}
      {target.settled && <GrayNote style={s.note} text={`저장하면 ${target.name} 님은 정산 완료가 풀려요`} />}
      {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
      <View style={s.row2}>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [s.btn, pressed && s.pressed]}><Text style={s.btnText}>닫기</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="저장하기" accessibilityState={{ busy: saving, disabled: saving }} disabled={saving} onPress={submit}
          style={({ pressed }) => [s.btn, s.btnPrimary, pressed && s.pressed]}>
          {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={[s.btnText, s.btnTextPrimary]}>저장하기</Text>}
        </Pressable>
      </View>
    </View>
  );
}

function SmallAction({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} hitSlop={4} style={({ pressed }) => [s.small, pressed && s.pressed]}>
      <Text style={s.smallText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  banner: { paddingHorizontal: 20, paddingTop: 10, gap: 4 },
  flex: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  key: { fontSize: 15, color: Colors.gray600 },
  value: { fontSize: 15, fontWeight: '600', color: Colors.black },
  valueEstimate: { color: Colors.gray500, fontWeight: '500' },
  estimateTag: { fontSize: 13, color: Colors.gray500 },
  weeks: { backgroundColor: Colors.white, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 4, marginTop: 2 },
  week: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  weekLabel: { fontSize: 14, color: Colors.gray700 },
  weekSub: { fontSize: 12, color: Colors.gray500, flexShrink: 1 },
  weekValue: { fontSize: 14, fontWeight: '500', color: Colors.gray700 },
  weekNone: { fontSize: 14, color: Colors.gray500 },
  add: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.white, marginTop: 10 },
  addText: { fontSize: 15, fontWeight: '600', color: Colors.action },
  lab: { fontSize: 13, color: Colors.gray500, marginTop: 6 },
  lead: { fontSize: 15, lineHeight: 24, color: Colors.gray600 },
  inputBox: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16, borderWidth: 2, borderColor: Colors.action, borderRadius: 14, paddingHorizontal: 16, minHeight: 60 },
  inputError: { borderColor: Colors.negative },
  input: { flex: 1, minWidth: 0, fontSize: 24, fontWeight: '600', color: Colors.black, paddingVertical: 10 },
  unit: { fontSize: 18, color: Colors.gray600 },
  error: { fontSize: 14, color: Colors.negative, marginTop: 8 },
  ref: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, minHeight: 44 },
  refText: { flex: 1, fontSize: 14, color: Colors.gray500 },
  small: { minHeight: 44, justifyContent: 'center' },
  smallText: { fontSize: 14, fontWeight: '600', color: Colors.action },
  note: { marginTop: 10 },
  row2: { flexDirection: 'row', gap: 8, marginTop: 20, marginBottom: 4 },
  btn: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100 },
  btnPrimary: { backgroundColor: Colors.action },
  btnText: { fontSize: 16, fontWeight: '600', color: Colors.gray700 },
  btnTextPrimary: { color: Colors.white },
  pressed: { opacity: 0.7 },
});
