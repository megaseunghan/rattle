import { useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Spacing } from '../../constants/designTokens';
import { useNotificationSettings } from '../../lib/hooks/useNotificationSettings';
import { NOTIFICATION_SETTING_DEFS, NotificationSettingDef } from '../../lib/services/notifications';
import { AppBar } from '../../lib/components/ui';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';

const GROUPS: NotificationSettingDef['group'][] = ['재고', '매출·손익'];

export default function NotificationSettingsScreen() {
  const { settings, loading, ready, error, savingKey, refetch, toggle } = useNotificationSettings();

  useEffect(() => { void refetch(); }, [refetch]);

  return (
    <SafeAreaView style={styles.container}>
      <AppBar title="알림 설정" onBack={() => router.back()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {loading ? (
          <SkeletonGroup label="알림 설정 불러오는 중" style={styles.skeleton}>
            {GROUPS.map(group => <View key={group} style={styles.group}>
              <Skeleton width={56} height={12} radius={6} />
              <View style={styles.card}>
                {NOTIFICATION_SETTING_DEFS.filter(d => d.group === group).map((def, i) => <View key={def.key} style={[styles.row, i > 0 && styles.rowBorder]}>
                  <View style={styles.rowText}><Skeleton width="52%" height={14} /><Skeleton width="78%" height={10} radius={6} style={styles.skeletonLine} /></View>
                  <Skeleton width={51} height={31} radius={16} />
                </View>)}
              </View>
            </View>)}
          </SkeletonGroup>
        ) : error ? (
          <ErrorMessage message={error} onRetry={() => { void refetch(); }} />
        ) : !ready ? (
          <Text style={styles.footnote}>로그인과 선택한 매장을 확인해주세요.</Text>
        ) : (
          <>
            {savingKey !== null && <Text accessibilityRole="alert" style={styles.footnote}>
              {NOTIFICATION_SETTING_DEFS.find(def => def.key === savingKey)?.label ?? '알림 설정'} 저장 중이에요.
            </Text>}
            {GROUPS.map(group => (
              <View key={group} style={styles.group}>
                <Text style={styles.groupTitle}>{group}</Text>
                <View style={styles.card}>
                  {NOTIFICATION_SETTING_DEFS.filter(d => d.group === group).map((def, i) => (
                    <View key={def.key} style={[styles.row, i > 0 && styles.rowBorder]}>
                      <View style={styles.rowText}>
                        <Text style={styles.rowLabel}>{def.label}</Text>
                        <Text style={styles.rowDesc}>{def.description}</Text>
                      </View>
                      <Switch
                        accessibilityLabel={def.label}
                        accessibilityHint={def.description}
                        hitSlop={{ top: 7, bottom: 7 }}
                        disabled={!ready || savingKey !== null}
                        accessibilityState={{ disabled: !ready || savingKey !== null, busy: savingKey === def.key }}
                        value={settings[def.key] ?? def.default}
                        onValueChange={v => { void toggle(def.key, v); }}
                        trackColor={{ false: Colors.gray200, true: Colors.primary }}
                        thumbColor={Colors.white}
                      />
                    </View>
                  ))}
                </View>
              </View>
            ))}

            <Text style={styles.footnote}>알림은 매장 단위로 적용돼요. 매장을 전환하면 해당 매장 설정이 표시돼요</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { padding: Spacing.screenX, paddingBottom: 40, gap: 20 },

  group: { gap: 8 },
  skeleton: { gap: 20 },
  skeletonLine: { marginTop: 6 },
  groupTitle: { fontSize: 13, fontWeight: '700', color: Colors.gray600 },
  card: { backgroundColor: Colors.white, borderRadius: 20, borderWidth: 1, borderColor: Colors.homeBorder, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 13, gap: 12 },
  rowBorder: { borderTopWidth: 0.5, borderTopColor: Colors.homeBorder },
  rowText: { flex: 1, gap: 3 },
  rowLabel: { fontSize: 14, fontWeight: '600', color: Colors.black },
  rowDesc: { fontSize: 12, lineHeight: 18, fontWeight: '400', color: Colors.gray600 },

  footnote: { fontSize: 12, fontWeight: '400', color: Colors.gray600, lineHeight: 18 },
});
