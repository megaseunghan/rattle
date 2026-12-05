/* design-system: DESIGN.md 「직원 정보 수정(S05)」 — 직원에서 뺄 때 마지막 근무일을 한 번 받는 시트.
 * 정규직 그 달 급여는 이 날까지 날짜로 나눠 계산한다(의도 문서 결원-대타-주휴-인건비). 입사일부터 오늘까지만 고를 수 있다. */
import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Type } from '../../../constants/designTokens';
import { DateWheel } from '../pickers';
import { FieldSheet } from '../join/FieldSheet';
import { initialResignDate, resignCaption, resignDateError } from './resignValues';

export interface ResignSheetProps {
  visible: boolean;
  name: string;
  joinedAt: string | null | undefined;
  /** 한국 날짜 오늘(YYYY-MM-DD) */
  today: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (resignedOn: string) => void;
}

export function ResignSheet({ visible, name, joinedAt, today, busy, onClose, onConfirm }: ResignSheetProps) {
  const [date, setDate] = useState(() => initialResignDate(joinedAt, today));
  const [moving, setMoving] = useState(false);
  useEffect(() => { if (visible) setDate(initialResignDate(joinedAt, today)); }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const error = resignDateError(date, joinedAt, today);
  return <FieldSheet visible={visible} onClose={onClose} busy={busy} scrollEnabled={!moving}
    title={`${name} 님 마지막 근무일`} subtitle="직원 목록에서 빼도 지난 급여 기록은 그대로 남아요."
    confirmLabel="직원에서 빼기" confirmDisabled={moving || !!error} onConfirm={() => { if (!error) onConfirm(date); }}>
    <DateWheel value={date} fallback={today} onChange={setDate} onMoving={setMoving} disabled={busy} caption={error ? undefined : resignCaption(date, today)} />
    {!!error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
  </FieldSheet>;
}

const styles = StyleSheet.create({
  error: { marginTop: 10, fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 20, color: Colors.negative },
});
