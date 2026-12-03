/* design-system: DESIGN.md — S39 매장 정보 v2: 줄을 누르면 아래 시트, '저장하기'로 그 줄만 저장. 마감 시간은 매장 만들기와 같은 휠. */
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';
import { ClosingTimeWheel } from '../ClosingTimeWheel';
import { PrimaryButton } from '../store-fill/FillParts';
import { MERIDIEMS, closingHourLabel, hourFrom12, hourTo12, type Meridiem } from './closingTime';

const HOURS = Array.from({ length: 12 }, (_, i) => `${i + 1}시`);

interface BaseSheetProps {
  visible: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
}

export interface TextValueSheetProps extends BaseSheetProps {
  title: string;
  initial: string;
  placeholder: string;
  /** 비우면 저장할 수 없다(매장 이름). 아니면 비워서 저장할 수 있다(주소). */
  required: boolean;
  requiredMessage?: string;
  onSave: (value: string) => void;
}

/** 매장 이름·주소 한 칸 시트. 열면 바로 커서가 칸에 있다. */
export function TextValueSheet({ visible, saving, error, onClose, title, initial, placeholder, required, requiredMessage, onSave }: TextValueSheetProps) {
  const [draft, setDraft] = useState(initial);
  const [touchedEmpty, setTouchedEmpty] = useState(false);
  useEffect(() => { if (visible) { setDraft(initial); setTouchedEmpty(false); } }, [visible, initial]);
  const trimmed = draft.trim();
  const same = trimmed === initial.trim();
  const clearing = !required && !trimmed && !same;
  const blocked = same || (required && !trimmed) || saving;
  const inlineError = required && touchedEmpty && !trimmed ? requiredMessage ?? null : error;
  function submit() {
    if (required && !trimmed) { setTouchedEmpty(true); return; }
    if (!blocked) onSave(trimmed);
  }
  return <TitledSheet visible={visible} title={title} onClose={saving ? () => {} : onClose}>
    <View style={[s.underline, s.underlineOn]}>
      <TextInput accessibilityLabel={title} value={draft} placeholder={placeholder} placeholderTextColor={Colors.gray300}
        onChangeText={text => { setDraft(text); if (text.trim()) setTouchedEmpty(false); }} onBlur={() => { if (required && !draft.trim()) setTouchedEmpty(true); }}
        editable={!saving} autoFocus returnKeyType="done" onSubmitEditing={submit} style={s.input} />
    </View>
    {inlineError ? <Text style={s.error} accessibilityRole="alert">{inlineError}</Text> : null}
    <PrimaryButton label={saving ? '저장하고 있어요' : clearing ? '주소 비우기' : '저장하기'} onPress={submit} disabled={blocked} />
  </TitledSheet>;
}

export interface ClosingTimeSheetProps extends BaseSheetProps {
  title: string;
  initialHour: number;
  onSave: (hour24: number) => void;
}

/** 마감 시간(24시간 영업이면 하루 나누는 시각). 오전/오후 + 1~12시 휠. 휠이 멈춘 뒤에만 저장할 수 있다. */
export function ClosingTimeSheet({ visible, saving, error, onClose, title, initialHour, onSave }: ClosingTimeSheetProps) {
  const start = hourTo12(initialHour);
  const [meridiem, setMeridiem] = useState<Meridiem>(start.meridiem);
  const [hour12, setHour12] = useState(start.hour12);
  const [openCount, setOpenCount] = useState(0);
  const moving = useRef({ meridiem: false, hour: false });
  const [anyMoving, setAnyMoving] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const value = hourTo12(initialHour);
    setMeridiem(value.meridiem); setHour12(value.hour12);
    moving.current = { meridiem: false, hour: false }; setAnyMoving(false);
    setOpenCount(count => count + 1);
  }, [visible, initialHour]);
  const hour24 = hourFrom12(meridiem, hour12);
  const label = closingHourLabel(hour24);
  function setMoving(key: 'meridiem' | 'hour', value: boolean) {
    moving.current = { ...moving.current, [key]: value };
    setAnyMoving(moving.current.meridiem || moving.current.hour);
  }
  return <TitledSheet visible={visible} title={title} onClose={saving ? () => {} : onClose}>
    <Text style={s.description}>이 시각을 기준으로 하루 매출을 나눠요.</Text>
    <Text style={s.range} accessibilityLiveRegion="polite"><Text style={s.rangeStrong}>{label}</Text>부터 다음 날 <Text style={s.rangeStrong}>{label}</Text>까지가 하루예요</Text>
    <View style={s.wheels}>
      <View pointerEvents="none" style={s.band} />
      <ClosingTimeWheel key={`m-${openCount}`} label="오전 오후" options={MERIDIEMS} index={MERIDIEMS.indexOf(meridiem)} disabled={saving}
        onChange={i => setMeridiem(MERIDIEMS[i])} onMoving={value => setMoving('meridiem', value)} />
      <ClosingTimeWheel key={`h-${openCount}`} label="시간" options={HOURS} index={hour12 - 1} disabled={saving}
        onChange={i => setHour12(i + 1)} onMoving={value => setMoving('hour', value)} />
    </View>
    {error ? <Text style={s.error} accessibilityRole="alert">{error}</Text> : null}
    <PrimaryButton label={saving ? '저장하고 있어요' : '저장하기'} onPress={() => onSave(hour24)} disabled={saving || anyMoving || hour24 === initialHour} />
  </TitledSheet>;
}

const s = StyleSheet.create({
  underline: { flexDirection: 'row', alignItems: 'center', minHeight: 52, marginTop: 4, borderBottomWidth: 2, borderBottomColor: Colors.gray200 },
  underlineOn: { borderBottomColor: Colors.primary },
  input: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 10, paddingHorizontal: 0, fontFamily: Fonts.wantedSemiBold, fontSize: 18, color: Colors.black },
  error: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.negative, marginTop: 8 },
  description: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  range: { fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 23, color: Colors.gray600, marginTop: 2 },
  rangeStrong: { fontFamily: Fonts.wantedBold, color: Colors.black },
  wheels: { flexDirection: 'row', gap: 8, marginTop: 16 },
  band: { position: 'absolute', left: 0, right: 0, top: 68, height: 44, borderRadius: 12, backgroundColor: Colors.bg },
});
