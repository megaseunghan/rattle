/* design-system: DESIGN.md 인건비(S05) — '정산 전 확인할 것 n건 ›' 줄과 그 줄이 여는 시트(사용자 결정 2026-12-02: 인건비 안 시트).
 * 노란 경고 대신 흰 카드 + 회색 정보 아이콘, 이름별 줄의 행동 글자만 파란색이다. */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import type { Employee } from '../../../types';
import { AppIcon } from '../../icons/AppIcon';
import type { CheckItem } from '../../payroll/adminLabor';
import { TitledSheet } from '../ui/TitledSheet';

export function CheckLine({ count, incomplete, onPress }: { count: number; incomplete: boolean; onPress: () => void }) {
  if (count === 0 && !incomplete) return null;
  const label = count > 0 ? `정산 전 확인할 것 ${count}건` : '정산 전 확인할 것을 다 불러오지 못했어요';
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.line, pressed && s.pressed]}>
    <AppIcon name="information-circle-outline" size={20} color={Colors.gray500} />
    {count > 0
      ? <Text style={s.lineText}>정산 전 확인할 것 <Text style={s.lineCount}>{count}</Text>건</Text>
      : <Text style={s.lineText}>정산 전 확인할 것을 다 불러오지 못했어요</Text>}
    <AppIcon name="chevron-forward" size={18} color={Colors.gray400} style={s.chev} />
  </Pressable>;
}

const TEXT: Record<CheckItem['kind'], { body: string; action: string }> = {
  missingRegular: { body: '급여를 아직 계산하지 않았어요', action: '계산하기' },
  missingPart: { body: '근무시간을 확인해야 해요', action: '확인하기' },
  minutes: { body: '근무시간을 아직 입력하지 않았어요', action: '입력하기' },
  joinedAt: { body: '입사일이 없어 등록일부터 임시로 계산하고 있어요', action: '입사일 입력' },
};

interface Props {
  visible: boolean;
  items: CheckItem[];
  /** 그 직원의 근무·급여를 바꿀 수 있는지(점장 본인은 false) */
  canChange: (employee: Employee) => boolean;
  onItem: (item: CheckItem) => void;
  /** 근무시간 제출 확인·QR 기록 실패처럼 자기 자료를 따로 받는 칸 */
  children?: ReactNode;
  empty: boolean;
  onClose: () => void;
  onDismiss?: () => void;
}

export function CheckSheet({ visible, items, canChange, onItem, children, empty, onClose, onDismiss }: Props) {
  return <TitledSheet visible={visible} title="정산 전 확인할 것" onClose={onClose} onDismiss={onDismiss}>
    <View style={s.body}>
      {items.length > 0 && <View>
        {items.map((item, index) => {
          const text = TEXT[item.kind];
          const allowed = item.kind === 'joinedAt' || canChange(item.employee);
          return <Pressable key={item.key} accessibilityRole="button" disabled={!allowed}
            accessibilityLabel={`${item.employee.name}, ${text.body}${allowed ? `, ${text.action}` : ''}`}
            onPress={() => onItem(item)} style={({ pressed }) => [s.row, index > 0 && s.rowBorder, pressed && s.pressed]}>
            <View style={s.rowText}>
              <Text style={s.name}>{item.employee.name}</Text>
              <Text style={s.desc}>{text.body}</Text>
            </View>
            <Text style={allowed ? s.action : s.muted}>{allowed ? text.action : '사장님 확인'}</Text>
          </Pressable>;
        })}
      </View>}
      {children}
      {empty && <Text style={s.empty}>지금은 확인할 것이 없어요</Text>}
    </View>
  </TitledSheet>;
}

const s = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingVertical: 6, paddingLeft: 20, paddingRight: 16, backgroundColor: Colors.white, borderRadius: 20 },
  pressed: { opacity: 0.7 },
  lineText: { flexShrink: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  lineCount: { fontFamily: Fonts.geistSemiBold, color: Colors.action },
  chev: { marginLeft: 'auto' },
  body: { gap: 16, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  rowText: { flex: 1, minWidth: 0 },
  name: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  desc: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  action: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
  muted: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray400 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, textAlign: 'center', paddingVertical: 24 },
});
