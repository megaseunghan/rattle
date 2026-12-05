/**
 * S21 알림 설정 (확정 2026-12-03, 질문함 #32 A안): 나에게만 적용되는 설정. 실제로 오는 알림만 보이고
 * 스위치마다 바로 저장한다. 사장·점장은 출퇴근 확인·매장 참여 요청도 고른다.
 */
import { Fragment } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing, Type } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useNotificationSettings, type PreferenceRowStatus } from '../../lib/hooks/useNotificationSettings';
import type { NotificationPreferenceDef } from '../../lib/services/notifications';
import { AppBar } from '../../lib/components/ui';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { usePushPermission } from '../../lib/push/usePushPermission';

function groupsOf(defs: readonly NotificationPreferenceDef[]): NotificationPreferenceDef['group'][] {
  return [...new Set(defs.map(def => def.group))];
}

export default function NotificationSettingsScreen() {
  const { store } = useAuth();
  const { defs, preferences, loading, error, rows, canSave, refetch, toggle } = useNotificationSettings();
  const groups = groupsOf(defs);
  // 휴대폰 알림이 꺼져 있으면(아직 안 물었거나 거절) 켜는 길을 알린다. 이 기기에서 쓸 수 없으면(예전 설치본) 보이지 않는다.
  const push = usePushPermission();
  const pushOff = push.permission === 'denied' || push.permission === 'undetermined';

  let body: React.ReactNode;
  if (loading) {
    body = <SkeletonGroup label="알림 설정 불러오는 중" style={styles.groups}>
      {groups.map(group => <View key={group} style={styles.group}>
        <Skeleton width={56} height={13} radius={6} />
        <View style={styles.card}>{defs.filter(def => def.group === group).map((def, index) => <View key={def.key} style={[styles.row, index > 0 && styles.rowBorder]}>
          <View style={styles.rowText}><Skeleton width="40%" height={15} /><Skeleton width="80%" height={13} radius={6} /></View>
          <Skeleton width={51} height={31} radius={16} />
        </View>)}</View>
      </View>)}
    </SkeletonGroup>;
  } else if (error || !preferences) {
    // 불러오지 못했을 때 기본값 스위치를 보이지 않는다(실제 설정과 다를 수 있음).
    body = <GrayNotice text={error ?? '로그인과 선택한 매장을 확인해 주세요.'} action={error ? '다시 시도' : undefined} onPress={() => { void refetch(); }} />;
  } else {
    body = <View style={styles.groups}>
      {groups.map(group => <View key={group} style={styles.group}>
        <Text accessibilityRole="header" style={styles.groupTitle}>{group}</Text>
        <View style={styles.card}>
          {defs.filter(def => def.group === group).map((def, index) => <Fragment key={def.key}>
            <PreferenceRow def={def} first={index === 0} value={preferences[def.key]} status={rows[def.key]} canSave={canSave}
              onChange={enabled => { void toggle(def.key, enabled); }} />
          </Fragment>)}
        </View>
      </View>)}
      {!canSave && <GrayNotice text="역할 미리보기 중에는 설정을 바꿀 수 없어요." />}
    </View>;
  }

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <AppBar title="알림 설정" onBack={() => router.back()} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {pushOff && <GrayNotice text="휴대폰 알림이 꺼져 있어요. 켜면 앱을 닫아도 소식을 받아요." action="켜기" onPress={() => { void push.enable(); }} />}
      {body}
      <Text style={styles.foot}>이 설정은 나에게만 적용돼요{store?.name ? ` · ${store.name}` : ''}</Text>
    </ScrollView>
  </SafeAreaView>;
}

interface PreferenceRowProps {
  def: NotificationPreferenceDef;
  first: boolean;
  value: boolean;
  status: PreferenceRowStatus | undefined;
  canSave: boolean;
  onChange: (enabled: boolean) => void;
}

function PreferenceRow({ def, first, value, status, canSave, onChange }: PreferenceRowProps) {
  const saving = status?.status === 'saving';
  return <View style={[styles.row, !first && styles.rowBorder]}>
    <View style={styles.rowText}>
      <Text style={styles.rowLabel}>{def.label}</Text>
      <Text style={styles.rowDesc}>{def.description}</Text>
      {saving && <Text accessibilityLiveRegion="polite" style={styles.status}>저장 중이에요</Text>}
      {status?.status === 'saved' && <Text accessibilityLiveRegion="polite" style={styles.status}>저장했어요</Text>}
      {status?.status === 'failed' && <View style={styles.failRow}>
        <Text accessibilityLiveRegion="polite" style={[styles.status, styles.statusError]}>저장하지 못했어요</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`${def.label} 다시 저장`} onPress={() => onChange(status.enabled)} hitSlop={4}
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}><Text style={styles.retryText}>다시 시도</Text></Pressable>
      </View>}
    </View>
    <Switch accessibilityLabel={def.label} accessibilityHint={def.description} value={value} disabled={!canSave || saving}
      accessibilityState={{ disabled: !canSave || saving, busy: saving, checked: value }}
      onValueChange={onChange} trackColor={{ false: Colors.gray200, true: Colors.primary }} thumbColor={Colors.white} />
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 40, gap: 12 },
  groups: { gap: 20 },
  group: { gap: 8 },
  groupTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray500, paddingHorizontal: 4 },
  card: { backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, paddingVertical: 12, paddingLeft: 20, paddingRight: 16 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  rowDesc: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500 },
  status: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, marginTop: 4 },
  statusError: { color: Colors.negative },
  failRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4, marginVertical: -8 },
  retryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action, marginTop: 4 },
  pressed: { opacity: 0.65 },
  foot: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500, textAlign: 'center', paddingTop: 8 },
});
