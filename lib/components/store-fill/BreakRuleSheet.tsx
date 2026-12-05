/* design-system: DESIGN.md — 매장 정보 › 휴게 시간 시트(확정 시안 O6). 사장님만 연다. 켠 날부터 적용하고 지난 기록은 그대로 둔다.
 * 휴게 시간 빼기 스위치 → 4시간·8시간 이상 일한 날 뺄 분 → 회색 안내 → [닫기][저장하기]. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import type { BreakPayType, StoreBreakRule } from '../../../types';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { confirmDiscard } from '../../utils/confirmDiscard';
import { GrayNotice } from '../join/GrayNotice';
import { FillSheet } from './FillSheet';
import { SheetNote } from './FillParts';
import {
  BREAK_MINUTE_OPTIONS, BREAK_TITLES, breakMinuteText, breakStartNote, initialBreakDraft, isBreakDraftChanged, isBreakDraftEdited, type BreakDraft,
} from './breakRuleValues';

const DESCRIPTIONS: Readonly<Record<BreakPayType, string>> = {
  hourly: '휴게 시간을 빼고 급여를 계산해요.',
  // 월급은 근무시간으로 계산하지 않는다(월급 그대로). 근무시간 표시에만 쓴다.
  monthly: '휴게 시간을 빼고 근무시간을 계산해요. 월급은 그대로예요.',
};
const WAIVE_NOTE = '휴게를 못 준 날은 그날 근무에서 ‘휴게 못 줬어요’를 눌러 주세요.';

export interface BreakRuleSheetProps {
  visible: boolean;
  payType: BreakPayType;
  rule: StoreBreakRule | null;
  /** 한국 날짜 오늘(YYYY-MM-DD) */
  today: string;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (draft: BreakDraft) => void;
}

export function BreakRuleSheet({ visible, payType, rule, today, saving, error, onClose, onSave }: BreakRuleSheetProps) {
  const [draft, setDraft] = useState<BreakDraft>(() => initialBreakDraft(rule));
  const [open, setOpen] = useState<'min4' | 'min8' | null>(null);
  useEffect(() => { if (visible) { setDraft(initialBreakDraft(rule)); setOpen(null); } }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = isBreakDraftChanged(rule, draft);
  const dirty = isBreakDraftEdited(rule, draft);
  const close = () => {
    if (saving) return;
    if (dirty) confirmDiscard(onClose, '고친 휴게 시간은 저장되지 않아요.');
    else onClose();
  };
  const note = payType === 'hourly' ? `${breakStartNote(today)}\n${WAIVE_NOTE}` : breakStartNote(today);
  return (
    <FillSheet visible={visible} onClose={close} title={BREAK_TITLES[payType]} description={DESCRIPTIONS[payType]}>
      <View style={styles.rows}>
        <View style={[styles.row, styles.first]}>
          <Text style={styles.label}>휴게 시간 빼기</Text>
          <Switch accessibilityLabel="휴게 시간 빼기" value={draft.enabled} disabled={saving}
            trackColor={{ false: Colors.gray200, true: Colors.action }} thumbColor={Colors.white} ios_backgroundColor={Colors.gray200}
            onValueChange={enabled => setDraft(current => ({ ...current, enabled }))} />
        </View>
        {draft.enabled && <>
          <MinutePick label="4시간 이상 일하면" value={draft.min4} open={open === 'min4'} disabled={saving}
            onToggle={() => setOpen(current => (current === 'min4' ? null : 'min4'))}
            onPick={min4 => { setDraft(current => ({ ...current, min4 })); setOpen(null); }} />
          <MinutePick label="8시간 이상 일하면" value={draft.min8} open={open === 'min8'} disabled={saving}
            onToggle={() => setOpen(current => (current === 'min8' ? null : 'min8'))}
            onPick={min8 => { setDraft(current => ({ ...current, min8 })); setOpen(null); }} />
        </>}
      </View>
      <GrayNotice message={note} />
      {error ? <SheetNote>{error}</SheetNote> : null}
      <View style={styles.buttons}>
        <Pressable accessibilityRole="button" disabled={saving} onPress={close} style={({ pressed }) => [styles.button, styles.secondary, pressed && styles.pressed]}>
          <Text style={styles.secondaryText}>닫기</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving || !changed }} disabled={saving || !changed}
          onPress={() => onSave(draft)} style={({ pressed }) => [styles.button, styles.primary, (saving || !changed) && styles.off, pressed && styles.pressed]}>
          <Text style={styles.primaryText}>{saving ? '저장하고 있어요' : '저장하기'}</Text>
        </Pressable>
      </View>
    </FillSheet>
  );
}

function MinutePick({ label, value, open, disabled, onToggle, onPick }: {
  label: string; value: number; open: boolean; disabled: boolean; onToggle: () => void; onPick: (minutes: number) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.pickHead}>
        <Text style={styles.label}>{label}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${breakMinuteText(value)}`} accessibilityState={{ expanded: open, disabled }}
          disabled={disabled} onPress={onToggle} style={({ pressed }) => [styles.select, pressed && styles.pressed]}>
          <Text style={styles.selectText}>{breakMinuteText(value)}</Text>
          <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray700} />
        </Pressable>
      </View>
      {open && <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {BREAK_MINUTE_OPTIONS.map(minutes => {
          const checked = minutes === value;
          return <Pressable key={minutes} accessibilityRole="radio" accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => onPick(minutes)}
            style={[styles.option, checked && styles.optionOn, disabled && styles.off]}>
            <Text style={[styles.optionText, checked && styles.optionTextOn]}>{breakMinuteText(minutes)}</Text>
          </Pressable>;
        })}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { marginTop: 12 },
  row: { borderTopWidth: 1, borderTopColor: Colors.gray100, paddingVertical: 8, minHeight: 60, justifyContent: 'center' },
  first: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray700 },
  select: { minHeight: 44, minWidth: 88, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 12, backgroundColor: Colors.gray100 },
  selectText: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.black },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  option: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, backgroundColor: Colors.gray50, justifyContent: 'center' },
  optionOn: { backgroundColor: Colors.bg },
  optionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray600 },
  optionTextOn: { color: Colors.action },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 20 },
  button: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.white },
  off: { opacity: 0.4 },
  pressed: { opacity: 0.8 },
});
