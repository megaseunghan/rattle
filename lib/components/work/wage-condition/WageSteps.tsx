/**
 * S23 급여 조건 바꾸기 단계 화면 조각(시안 WP-v1, 확정 2026-12-03 · docs/intent/근무-급여-세부-화면.md).
 * 1 언제부터(오늘부터 / 다음 급여 기간부터 / 날짜 고르기) → 2 얼마로 → 3 이대로 바꿀까요?
 * 계산·저장은 화면(app/payroll/wage-condition.tsx)이 맡고, 여기서는 보여 주기와 입력만 한다.
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Radius, Type } from '../../../../constants/designTokens';
import type { WageHistory } from '../../../../types';
import { DateWheel, formatKoreanDate } from '../../pickers';
import { formatMoneyInput, UnderlineInput } from '../../join/UnderlineInput';
import { InfoNote } from '../../payroll/payrollUi';
import { NumericText } from '../../ui/NumericText';

export type WageDateChoice = 'join' | 'today' | 'next' | 'pick';
export interface WageDateOption { key: WageDateChoice; title: string; date: string }

const won = (value: number | null | undefined) => value == null ? '확인 필요' : `${Math.round(value).toLocaleString('ko-KR')}원`;
const shortDate = (iso: string) => formatKoreanDate(iso).replace(/^\d{4}년 /, '');

export function StepHead({ step, title, caption }: { step: 1 | 2 | 3; title: string; caption?: string }) {
  return <View style={s.head}>
    <Text style={s.step} accessibilityLabel={`3단계 중 ${step}단계`}>{step}/3</Text>
    <Text style={s.title} accessibilityRole="header">{title}</Text>
    {!!caption && <Text style={s.caption}>{caption}</Text>}
  </View>;
}

export function DateStep({ options, choice, date, pickFallback, maxYear, error, history, partTime, onChoose, onPick }: {
  options: WageDateOption[]; choice: WageDateChoice; date: string; pickFallback: string; maxYear: number; error: string | null;
  history: WageHistory[]; partTime: boolean; onChoose: (option: WageDateOption) => void; onPick: (iso: string) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  return <View>
    <View style={s.options} accessibilityRole="radiogroup" accessibilityLabel="적용일">
      {options.map(option => {
        const active = option.key === choice;
        const detail = option.key === 'pick' ? (active ? `${shortDate(date)}부터` : '지난 날짜도 고를 수 있어요') : `${shortDate(option.date)}부터`;
        return <Pressable key={option.key} accessibilityRole="radio" accessibilityLabel={option.title} accessibilityState={{ checked: active }}
          onPress={() => onChoose(option)} style={({ pressed }) => [s.option, active && s.optionOn, pressed && s.pressed]} testID={`wage-date-${option.key}`}>
          <Text style={[s.optionTitle, active && s.optionTitleOn]}>{option.title}</Text>
          <Text style={s.optionDate}>{detail}</Text>
        </Pressable>;
      })}
    </View>
    {choice === 'pick' && <View style={s.wheelCard}>
      <DateWheel value={date} fallback={pickFallback} maxYear={maxYear} onChange={onPick} caption={`${formatKoreanDate(date)}부터 바꿔요.`} />
    </View>}
    {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showHistory }} onPress={() => setShowHistory(value => !value)} style={s.quiet}>
      <Text style={s.quietText}>{showHistory ? '바꾼 기록 접기' : `바꾼 기록 보기 · ${history.length}건`}</Text>
    </Pressable>
    {showHistory && <View style={s.listCard}>
      {history.length ? history.map((row, index) => <View key={row.id} style={[s.histRow, index > 0 && s.histBorder]}>
        <Text style={s.histDate}>{formatKoreanDate(row.effective_date)}</Text>
        <NumericText style={s.histAmount}>{partTime ? `시급 ${won(row.hourly_wage)}` : `기본급 ${won(Number(row.base_salary))}`} · 비과세 {won(Number(row.non_taxable))}</NumericText>
      </View>) : <Text style={s.histEmpty}>아직 바꾼 기록이 없어요</Text>}
    </View>}
  </View>;
}

export function AmountStep({ label, amount, nonTax, memo, current, error, onAmount, onNonTax, onMemo, onFocusField }: {
  label: string; amount: string; nonTax: string; memo: string; current: number | null; error: string | null;
  onAmount: (value: string) => void; onNonTax: (value: string) => void; onMemo: (value: string) => void; onFocusField: (field: string) => void;
}) {
  const value = Number(amount.replace(/,/g, '')) || null;
  const diff = value != null && current != null ? value - current : null;
  return <View>
    <Text style={s.fieldLabel}>새 {label}</Text>
    <UnderlineInput label={`새 ${label}`} value={amount} unit="원" numeric keyboardType="number-pad" maxLength={13} autoFocus
      onFocus={() => onFocusField('amount')} onChangeText={text => onAmount(formatMoneyInput(text))} />
    {diff != null && diff !== 0 && <Text style={s.hint}>지금보다 <NumericText style={s.hintNum}>{Math.abs(diff).toLocaleString('ko-KR')}</NumericText>원 {diff > 0 ? '올라요' : '내려요'}</Text>}
    <Text style={[s.fieldLabel, s.gap]}>비과세(식대 등) · 없으면 비워 두세요</Text>
    <UnderlineInput label="비과세" value={nonTax} unit="원" numeric keyboardType="number-pad" maxLength={13} placeholder="0"
      onFocus={() => onFocusField('nonTax')} onChangeText={text => onNonTax(formatMoneyInput(text))} />
    <Text style={[s.fieldLabel, s.gap]}>바꾸는 이유 · 선택</Text>
    <UnderlineInput label="바꾸는 이유" value={memo} maxLength={1000} placeholder="예: 계약서 다시 씀"
      onFocus={() => onFocusField('memo')} onChangeText={onMemo} />
    {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
  </View>;
}

function ReviewRow({ label, children, onEdit, disabled, last = false }: { label: string; children: ReactNode; onEdit?: () => void; disabled?: boolean; last?: boolean }) {
  return <View style={[s.reviewRow, !last && s.reviewBorder]}>
    <Text style={s.reviewKey}>{label}</Text>
    <View style={s.reviewValue}>{children}</View>
    {onEdit && <Pressable accessibilityRole="button" accessibilityLabel={`${label} 고치기`} disabled={disabled} onPress={onEdit} style={s.edit}>
      <Text style={[s.editText, disabled && s.disabledText]}>고치기</Text>
    </Pressable>}
  </View>;
}

export function ReviewStep({ who, date, label, current, amount, nonTax, memo, error, locked, onEditDate, onEditAmount }: {
  who: string; date: string; label: string; current: number | null; amount: number; nonTax: number; memo: string; error: string | null;
  locked: boolean; onEditDate: () => void; onEditAmount: () => void;
}) {
  return <View style={s.reviewWrap}>
    <View style={[s.listCard, s.reviewCard]}>
      <ReviewRow label="누구"><Text style={s.reviewText}>{who}</Text></ReviewRow>
      <ReviewRow label="언제부터" onEdit={onEditDate} disabled={locked}><Text style={s.reviewText}>{formatKoreanDate(date)}</Text></ReviewRow>
      <ReviewRow label={label} onEdit={onEditAmount} disabled={locked}>
        <Text style={s.reviewText}>{current != null && current !== amount ? <><NumericText style={s.struck}>{won(current)}</NumericText> → </> : null}<NumericText style={s.reviewNum}>{won(amount)}</NumericText></Text>
      </ReviewRow>
      <ReviewRow label="비과세" onEdit={onEditAmount} disabled={locked}>
        {nonTax ? <NumericText style={s.reviewNum}>{won(nonTax)}</NumericText> : <Text style={s.reviewMuted}>없음</Text>}
      </ReviewRow>
      <ReviewRow label="이유" onEdit={onEditAmount} disabled={locked} last>
        {memo ? <Text style={s.reviewText}>{memo}</Text> : <Text style={s.reviewMuted}>적지 않음</Text>}
      </ReviewRow>
    </View>
    <InfoNote>이미 만든 월 급여 명세는 그대로 둬요. 명세가 없는 달의 손익은 바뀐 조건으로 다시 계산돼요.</InfoNote>
    {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
  </View>;
}

const s = StyleSheet.create({
  head: { marginBottom: 16 },
  step: { fontFamily: Fonts.geistSemiBold, fontSize: Type.base, color: Colors.action },
  title: { fontFamily: Fonts.wantedBold, fontSize: 22, lineHeight: 31, color: Colors.black, marginTop: 4 },
  caption: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, marginTop: 6 },
  options: { gap: 8 },
  option: { ...CardStyle, minHeight: 64, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12, borderRadius: Radius.xl },
  optionOn: { backgroundColor: Colors.bg },
  optionTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black },
  optionTitleOn: { color: Colors.action },
  optionDate: { marginTop: 3, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray600 },
  pressed: { opacity: 0.7 },
  wheelCard: { ...CardStyle, paddingHorizontal: 12, paddingVertical: 14, marginTop: 8 },
  error: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 19, color: Colors.danger, marginTop: 10, paddingHorizontal: 4 },
  quiet: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  quietText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  listCard: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 4 },
  histRow: { paddingVertical: 12, gap: 2 },
  histBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.hairline },
  histDate: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray600 },
  histAmount: { fontFamily: Fonts.geistMedium, fontSize: Type.base, color: Colors.black },
  histEmpty: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, textAlign: 'center', paddingVertical: 16 },
  fieldLabel: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray600 },
  gap: { marginTop: 24 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, marginTop: 6 },
  hintNum: { fontFamily: Fonts.geistMedium, color: Colors.gray600 },
  reviewWrap: { gap: 12 },
  reviewCard: { paddingVertical: 2 },
  reviewRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 14 },
  reviewBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.hairline },
  reviewKey: { width: 64, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, paddingTop: 1 },
  reviewValue: { flex: 1, minWidth: 0 },
  reviewText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, lineHeight: 22, color: Colors.black },
  reviewNum: { fontFamily: Fonts.geistSemiBold, fontSize: Type.md, color: Colors.black },
  reviewMuted: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray500 },
  struck: { fontFamily: Fonts.geistMedium, color: Colors.gray400, textDecorationLine: 'line-through' },
  edit: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'flex-start', marginVertical: -12, paddingTop: 12 },
  editText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  disabledText: { color: Colors.gray300 },
});
