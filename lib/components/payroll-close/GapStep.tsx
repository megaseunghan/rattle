/* design-system: S22 급여 마감 v4 · 1단계 빠진 것 채우기. 빠진 사람을 이름으로 보이고 그 자리에서 채운다. */
import { StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import type { GapRow } from '../../payroll/close';
import { ActionText, Chip, StepCard } from './parts';

export function employmentLabel(type: string): string {
  return type === 'part_time' ? '파트타이머' : '정규직';
}

interface GapStepProps {
  gaps: GapRow[];
  /** 채우는 중인 직원 ID(명세 계산 중) */
  busyId: string | null;
  canFill: (gap: GapRow) => boolean;
  onFill: (gap: GapRow) => void;
}

export function GapStep({ gaps, busyId, canFill, onFill }: GapStepProps) {
  if (gaps.length === 0) return <StepCard n={1} title="빠진 것 채우기" sub="모두 채웠어요" look="closed" />;
  return (
    <StepCard n={1} title="빠진 것 채우기" sub={`${gaps.length}건 남았어요`} look="open">
      {gaps.map((gap, index) => {
        const slip = gap.kind === 'regular_slip';
        const allowed = canFill(gap);
        return (
          <View key={gap.employee.id} style={[s.row, index > 0 && s.rowBorder]}>
            <View style={s.left}>
              <View style={s.name}><Text style={s.nameText} numberOfLines={1}>{gap.employee.name}</Text><Chip label={employmentLabel(gap.employee.employment_type)} /></View>
              <Text style={s.sub}>{allowed ? (slip ? '명세 작성 전이에요' : '근무시간 입력 전이에요') : '본인 급여는 사장님이 작성해요'}</Text>
            </View>
            {allowed && <ActionText label={busyId === gap.employee.id ? '작성하는 중' : slip ? '명세 작성하기' : '근무시간 입력하기'}
              accessibilityLabel={`${gap.employee.name} ${slip ? '명세 작성하기' : '근무시간 입력하기'}`}
              disabled={busyId !== null} onPress={() => onFill(gap)} />}
          </View>
        );
      })}
    </StepCard>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 12, minHeight: 64 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  left: { flex: 1, minWidth: 0 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  nameText: { fontSize: 16, fontWeight: '600', color: Colors.black, flexShrink: 1 },
  sub: { fontSize: 14, color: Colors.gray500, marginTop: 3 },
});
