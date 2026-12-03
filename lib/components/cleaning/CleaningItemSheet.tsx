/**
 * S10 항목 고치기 시트(확정 2026-12-03): 이름(요일별이면 요일도) 고치기·지우기. 지우기는 시트 안에서 한 번 더 확인한다(창 없음).
 * 저장 실패면 입력을 그대로 두고 시트 안에 회색 안내를 보인다.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';
import { GrayNotice } from '../notifications/GrayNotice';
import { WeekdayPicker } from './WeekdayPicker';
import type { CleaningItem } from '../../../types';

export interface CleaningItemSheetProps {
  item: CleaningItem | null;
  pending: 'edit' | 'delete' | null;
  error: string | null;
  onClose: () => void;
  onSave: (title: string, weekday: number | undefined) => void;
  onDelete: () => void;
}

export function CleaningItemSheet({ item, pending, error, onClose, onSave, onDelete }: CleaningItemSheetProps) {
  const [title, setTitle] = useState('');
  const [weekday, setWeekday] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const input = useRef<TextInput>(null);
  const isWeekday = item?.segment === 'weekday';
  useEffect(() => {
    if (!item) return;
    setTitle(item.title); setWeekday(item.weekday ?? 0); setConfirming(false);
  }, [item?.id]);
  const busy = pending !== null;
  const trimmed = title.trim();
  const unchanged = !!item && trimmed === item.title && (!isWeekday || weekday === item.weekday);

  return <TitledSheet visible={!!item} title="항목 고치기" onClose={() => { if (!busy) onClose(); }}>
    <Text style={styles.label}>이름</Text>
    <TextInput ref={input} autoFocus accessibilityLabel="항목 이름" value={title} onChangeText={setTitle} editable={!busy}
      style={styles.input} returnKeyType="done" maxLength={80} onSubmitEditing={() => { if (trimmed && !unchanged) onSave(trimmed, isWeekday ? weekday : undefined); }} />
    {isWeekday && <><Text style={[styles.label, styles.labelGap]}>요일</Text><WeekdayPicker large value={weekday} onChange={setWeekday} disabled={busy} /></>}
    {error && <View style={styles.notice}><GrayNotice text={error} /></View>}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={({ pressed }) => [styles.btn, styles.btnGhost, pressed && styles.pressed]}>
        <Text style={styles.btnGhostText}>닫기</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="항목 저장하기" accessibilityState={{ disabled: busy || !trimmed || unchanged, busy: pending === 'edit' }}
        disabled={busy || !trimmed || unchanged} onPress={() => onSave(trimmed, isWeekday ? weekday : undefined)}
        style={({ pressed }) => [styles.btn, styles.btnPrimary, (busy || !trimmed || unchanged) && styles.disabled, pressed && styles.pressed]}>
        {pending === 'edit' ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.btnPrimaryText}>저장하기</Text>}
      </Pressable>
    </View>
    {confirming ? <View style={styles.confirm}>
      <Text style={styles.confirmText}>지우면 이 항목의 체크 기록도 모두 지워져요.</Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirming(false)} style={({ pressed }) => [styles.btn, styles.btnGhost, pressed && styles.pressed]}>
          <Text style={styles.btnGhostText}>그대로 두기</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="이 항목 지우기 확인" disabled={busy} onPress={onDelete}
          style={({ pressed }) => [styles.btn, styles.btnDanger, pressed && styles.pressed]}>
          {pending === 'delete' ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.btnPrimaryText}>지우기</Text>}
        </Pressable>
      </View>
    </View> : <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirming(true)} style={({ pressed }) => [styles.btn, styles.deleteLink, pressed && styles.pressed]}>
      <Text style={styles.deleteText}>이 항목 지우기</Text>
    </Pressable>}
  </TitledSheet>;
}

const styles = StyleSheet.create({
  label: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500, marginBottom: 6 },
  labelGap: { marginTop: 18, marginBottom: 8 },
  input: { minHeight: 48, borderBottomWidth: 2, borderBottomColor: Colors.action, fontFamily: Fonts.wantedRegular, fontSize: 17, color: Colors.black, paddingVertical: 8 },
  notice: { marginTop: 12 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 16 },
  btn: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: Colors.gray100 },
  btnGhostText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  btnPrimary: { backgroundColor: Colors.action },
  btnDanger: { backgroundColor: Colors.negative },
  btnPrimaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  deleteLink: { flex: 0, marginTop: 8, backgroundColor: Colors.white },
  deleteText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.negative },
  confirm: { marginTop: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  confirmText: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray600 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
