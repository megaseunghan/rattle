/* design-system: DESIGN.md — S40 품목 정보·S41 품목 추가 카드 틀(2026-12-03 질문함 RQ-42).
 * 흰 카드(이름·분류 / 단위 + 묶음 / 남은 양 / 단가), 칸 안에 단위 글자, 오류는 칸 아래 빨간 글. */
import { useCallback, useRef, type ReactNode, type Ref, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type LayoutChangeEvent, type ScrollView, type TextInputProps } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { CardHeader, FieldError, PurchaseCard } from '../purchase/PurchaseUi';
import { AppIcon } from '../../icons/AppIcon';

export function FormCard({ title, meta, children, onLayout }: {
  title: string; meta?: string; children: ReactNode; onLayout?: (event: LayoutChangeEvent) => void;
}) {
  return <View onLayout={onLayout}>
    <PurchaseCard padded><CardHeader title={title} meta={meta} />{children}</PurchaseCard>
  </View>;
}

export function FieldLabel({ children }: { children: string }) {
  return <Text style={s.label}>{children}</Text>;
}

/** 숫자 칸: 오른쪽 정렬 숫자 + 칸 안 단위 글자('kg', '원 / 1kg'). */
export function AmountField({ value, onChangeText, suffix, accessibilityLabel, editable = true, error, placeholder = '0', inputRef, onFocus, onBlur }: {
  value: string; onChangeText: (text: string) => void; suffix: string; accessibilityLabel: string;
  editable?: boolean; error?: string; placeholder?: string; inputRef?: Ref<TextInput>;
  onFocus?: TextInputProps['onFocus']; onBlur?: TextInputProps['onBlur'];
}) {
  return <View>
    <View style={[s.field, !editable && s.fieldReadOnly, !!error && s.fieldBad]}>
      <TextInput ref={inputRef} value={value} onChangeText={onChangeText} editable={editable} accessibilityLabel={accessibilityLabel}
        keyboardType="decimal-pad" inputMode="decimal" maxLength={12} placeholder={placeholder} placeholderTextColor={Colors.gray400}
        onFocus={onFocus} onBlur={onBlur} style={s.amountInput} />
      <Text style={s.suffix} numberOfLines={1}>{suffix}</Text>
    </View>
    <FieldError message={error} />
  </View>;
}

/** 글자 칸(품목 이름). */
export function TextField({ value, onChangeText, placeholder, accessibilityLabel, editable = true, error, inputRef, onFocus, onBlur }: {
  value: string; onChangeText: (text: string) => void; placeholder: string; accessibilityLabel: string;
  editable?: boolean; error?: string; inputRef?: Ref<TextInput>;
  onFocus?: TextInputProps['onFocus']; onBlur?: TextInputProps['onBlur'];
}) {
  return <View>
    <TextInput ref={inputRef} value={value} onChangeText={onChangeText} editable={editable} accessibilityLabel={accessibilityLabel}
      placeholder={placeholder} placeholderTextColor={Colors.gray400} maxLength={60} returnKeyType="done"
      onFocus={onFocus} onBlur={onBlur} style={[s.field, s.textInput, !editable && s.fieldReadOnly, !!error && s.fieldBad]} />
    <FieldError message={error} />
  </View>;
}

/** 고르는 칩(분류는 다시 누르면 해제, 단위는 하나만). */
export function ChoiceChips({ options, value, onSelect, role, disabled = false, accessibilityLabel }: {
  options: readonly string[]; value: string; onSelect: (option: string) => void; role: 'radio' | 'button';
  disabled?: boolean; accessibilityLabel?: string;
}) {
  return <View style={s.chips} accessibilityRole={role === 'radio' ? 'radiogroup' : undefined} accessibilityLabel={accessibilityLabel}>
    {options.map(option => {
      const on = option === value;
      return <Pressable key={option} onPress={() => onSelect(option)} disabled={disabled} accessibilityRole={role}
        accessibilityState={role === 'radio' ? { checked: on, disabled } : { selected: on, disabled }}
        style={({ pressed }) => [s.chip, on && s.chipOn, pressed && s.pressed]}>
        <Text style={[s.chipText, on && s.chipTextOn]}>{option}</Text>
      </Pressable>;
    })}
  </View>;
}

export function HelpText({ children }: { children: string }) {
  return <Text style={s.help}>{children}</Text>;
}

/** 오른쪽 정렬 숫자 안내('1봉지 = 28,000원'). */
export function NumberHint({ children }: { children: string }) {
  return <Text style={s.hint}>{children}</Text>;
}

/** 옅은 파랑 안내 한 줄(단위를 바꿨을 때). */
export function InfoNote({ children }: { children: string }) {
  return <View style={s.note} accessibilityRole="alert">
    <AppIcon name="information-circle-outline" size={16} color={Colors.action} />
    <Text style={s.noteText}>{children}</Text>
  </View>;
}

export function TwoColumns({ children }: { children: ReactNode }) {
  return <View style={s.two}>{children}</View>;
}

export function Column({ children }: { children: ReactNode }) {
  return <View style={s.column}>{children}</View>;
}

export const formStyles = StyleSheet.create({
  canvas: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  outsideHelp: { paddingHorizontal: 4, marginTop: -6, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
});

const s = StyleSheet.create({
  label: { marginTop: 12, marginBottom: 6, fontFamily: Fonts.wantedSemiBold, fontSize: 13, color: Colors.gray600 },
  field: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.homeBorder, backgroundColor: Colors.white },
  fieldReadOnly: { backgroundColor: Colors.gray100 },
  fieldBad: { borderColor: Colors.negative },
  textInput: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  amountInput: { flex: 1, minWidth: 0, paddingVertical: 10, textAlign: 'right', fontFamily: Fonts.geistSemiBold, fontVariant: ['tabular-nums'], fontSize: 16, color: Colors.black },
  suffix: { flexShrink: 0, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray500 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minWidth: 44, minHeight: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.homeBorder, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  chipOn: { borderColor: Colors.primary, backgroundColor: Colors.bg },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray600 },
  chipTextOn: { color: Colors.action },
  pressed: { opacity: 0.75 },
  help: { marginTop: 8, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  hint: { marginTop: 4, textAlign: 'right', fontFamily: Fonts.geistRegular, fontVariant: ['tabular-nums'], fontSize: 13, color: Colors.gray500 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: Colors.tinted },
  noteText: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 13, lineHeight: 19, color: Colors.action },
  two: { flexDirection: 'row', gap: 10 },
  column: { flex: 1, minWidth: 0 },
});

export type FormCardKey = 'name' | 'unit' | 'amount' | 'price';

/** 오류 칸 → 그 칸이 든 카드. */
export function cardOfField(field: 'name' | 'pack' | 'current' | 'min' | 'price'): FormCardKey {
  if (field === 'pack') return 'unit';
  if (field === 'current' || field === 'min') return 'amount';
  return field;
}

/** 카드 위치를 기억해 두었다가 첫 오류 카드로 올려 보인다. */
export function useCardScroll<K extends string = FormCardKey>(scrollRef: RefObject<ScrollView | null>) {
  const positions = useRef(new Map<K, number>());
  const onCardLayout = useCallback((key: K) => (event: LayoutChangeEvent) => {
    positions.current.set(key, event.nativeEvent.layout.y);
  }, []);
  const scrollToCard = useCallback((key: K) => {
    const y = positions.current.get(key);
    if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, y - CARD_SCROLL_GAP), animated: true });
  }, [scrollRef]);
  return { onCardLayout, scrollToCard };
}

/** 오류 카드로 올릴 때 위에 남길 여유 */
const CARD_SCROLL_GAP = 8;
