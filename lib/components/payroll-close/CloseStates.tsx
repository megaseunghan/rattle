/* design-system: S22 급여 마감 v4 · 불러오는 중(금액·줄 자리만 스켈레톤)·불러오기 실패·빈 달·권한 없음. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '../../../constants/colors';
import { AppIcon } from '../../icons/AppIcon';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { ActionText, StepCard } from './parts';
import { settleTitle } from './SettleStep';

export function CloseLoading({ ownerTitle }: { ownerTitle: boolean }) {
  return (
    <SkeletonGroup label="급여 마감 불러오는 중" style={s.gap}>
      <View style={s.sumRow}><Text style={s.sumText}>예상 실수령</Text><Skeleton width={120} height={22} /></View>
      <View style={s.card}>
        <Text style={s.stepTitle}>빠진 것 채우기</Text>
        {[0, 1].map(i => <View key={i} style={s.skRow}><Skeleton width={110} height={18} /><Skeleton width={150} height={14} radius={6} /></View>)}
      </View>
      <StepCard n={2} title="명세 살펴보기" sub=" " look="locked" />
      <StepCard n={3} title={settleTitle(ownerTitle)} sub=" " look="locked" />
    </SkeletonGroup>
  );
}

export function CloseFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={s.card} accessibilityLiveRegion="polite">
      <Text style={s.title}>급여 정보를 불러오지 못했어요</Text>
      <Text style={s.body}>인터넷 연결을 확인하고 다시 해 주세요.</Text>
      <View style={s.actRow}><ActionText label="다시 불러오기" onPress={onRetry} /></View>
    </View>
  );
}

export function CloseEmpty({ month, onWrite }: { month: number; onWrite: () => void }) {
  return (
    <View style={s.card}>
      <Text style={s.title}>{month}월에 작성한 명세가 없어요</Text>
      <Text style={s.body}>인건비에서 명세를 작성하면 여기서 마감할 수 있어요</Text>
      <View style={s.actRow}><ActionText label="명세 작성하기" onPress={onWrite} /></View>
    </View>
  );
}

export function CloseNoPermission() {
  return (
    <View style={s.noperm}>
      <View style={s.ill}><AppIcon name="lock-closed-outline" size={26} color={Colors.gray500} /></View>
      <Text style={s.nopermTitle}>급여 마감은 사장님·점장님만 볼 수 있어요</Text>
      <Text style={s.nopermBody}>내 급여는 내 근무에서 볼 수 있어요</Text>
      <Pressable accessibilityRole="button" onPress={() => router.replace({ pathname: '/(tabs)', params: { targetTab: 'work' } } as never)} style={({ pressed }) => [s.btn, pressed && s.pressed]}>
        <Text style={s.btnText}>내 급여 보기</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  gap: { gap: 12 },
  sumRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, minHeight: 28 },
  sumText: { fontSize: 15, color: Colors.gray600 },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: 20, paddingVertical: 18 },
  stepTitle: { fontSize: 17, fontWeight: '700', color: Colors.black, marginBottom: 6 },
  skRow: { gap: 6, paddingVertical: 10 },
  title: { fontSize: 17, fontWeight: '600', color: Colors.gray700 },
  body: { fontSize: 14, lineHeight: 21, color: Colors.gray500, marginTop: 4 },
  actRow: { flexDirection: 'row', marginTop: 2, marginLeft: -8 },
  noperm: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 20, paddingBottom: 32 },
  ill: { width: 56, height: 56, borderRadius: 28, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  nopermTitle: { fontSize: 17, fontWeight: '700', color: Colors.black, textAlign: 'center' },
  nopermBody: { fontSize: 14, lineHeight: 22, color: Colors.gray500, marginTop: 6, textAlign: 'center' },
  btn: { minHeight: 52, minWidth: 200, borderRadius: 14, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', marginTop: 20, paddingHorizontal: 24 },
  btnText: { fontSize: 16, fontWeight: '600', color: Colors.gray700 },
  pressed: { opacity: 0.7 },
});
