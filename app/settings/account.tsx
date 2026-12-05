/**
 * S33 내 정보(확정 2026-12-03): 대표 이미지(2026-12-05) + 로그인 계정 카드 + '이름'·'휴대폰 번호' 줄. 줄을 누르면 시트에서 그 항목만 저장한다.
 * 결과는 창 대신 화면 안 안내로 보인다. 역할 미리보기 중에는 저장하지 않는다.
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { AppBar } from '../../lib/components/ui';
import { AppIcon } from '../../lib/icons/AppIcon';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useScopedWriteGuard } from '../../lib/hooks/useScopedWriteGuard';
import { updateUserProfileField } from '../../lib/services/profile';
import { getErrorMessage } from '../../lib/utils/error';
import { formatPhone } from '../../lib/components/join/joinQuestions';
import { ProfileField, ProfileFieldSheet } from '../../lib/components/account/ProfileFieldSheet';
import { AccountAvatar, type AccountAvatarResult } from '../../lib/components/account/AccountAvatar';

const PROVIDER_LABELS: Record<string, string> = { kakao: '카카오', google: 'Google', apple: 'Apple', email: '이메일' };
const SAVED_LABELS: Record<ProfileField, string> = { name: '이름을 저장했어요', phone: '휴대폰 번호를 저장했어요' };

interface Profile { name: string; phone: string }

export default function AccountScreen() {
  const { user } = useAuth();
  const canWrite = useScopedWriteGuard([]);
  const readProfile = (): Profile => {
    const meta = (user?.user_metadata ?? {}) as { full_name?: string; phone?: string | null };
    return { name: meta.full_name ?? '', phone: meta.phone ?? '' };
  };
  const [profile, setProfile] = useState<Profile>(readProfile);
  const [field, setField] = useState<ProfileField | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const mounted = useRef(true);
  const userIdRef = useRef(user?.id); userIdRef.current = user?.id;
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => { setProfile(readProfile()); setField(null); setSaved(null); setAvatarError(null); }, [user?.id]);

  const provider = (user?.app_metadata?.provider as string | undefined) ?? 'email';
  const providerName = PROVIDER_LABELS[provider] ?? provider;

  function open(next: ProfileField) { setError(null); setSaved(null); setAvatarError(null); setField(next); }
  function onAvatarResult(result: AccountAvatarResult) {
    setSaved(result?.kind === 'saved' ? result.text : null);
    setAvatarError(result?.kind === 'error' ? result.text : null);
  }

  async function save(value: string) {
    if (!field || saving) return;
    const target = field;
    const startedFor = user?.id;
    const stored = target === 'phone' ? value.replace(/\D/g, '') : value.trim();
    setSaving(true); setError(null);
    try {
      if (!canWrite()) { setError('역할 미리보기 중에는 저장할 수 없어요.'); return; }
      // 그 항목만 저장한다(다른 항목은 서버 값을 건드리지 않는다).
      await updateUserProfileField(target, stored);
      if (!mounted.current || userIdRef.current !== startedFor) return;
      setProfile(previous => ({ ...previous, [target]: stored })); setField(null); setSaved(SAVED_LABELS[target]);
    } catch (e: unknown) {
      if (mounted.current) setError(getErrorMessage(e, '저장하지 못했어요. 적은 내용은 그대로 두었어요.'));
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <AppBar title="내 정보" onBack={() => router.back()} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <AccountAvatar name={profile.name || user?.email || ''} onResult={onAvatarResult} />
      <View style={styles.card} accessible accessibilityLabel={`${providerName}로 로그인했어요, ${user?.email ?? ''}`}>
        <View style={styles.accountRow}>
          <View style={styles.accountIcon}><AppIcon name="person-outline" size={20} color={Colors.gray600} accessible={false} /></View>
          <View style={styles.accountText}>
            <Text style={styles.accountCaption}>{providerName}로 로그인했어요</Text>
            <Text style={styles.accountEmail} numberOfLines={1}>{user?.email ?? '이메일 정보 없음'}</Text>
          </View>
        </View>
      </View>
      <View style={styles.card}>
        <FieldRow label="이름" value={profile.name} placeholder="적어 주세요" onPress={() => open('name')} />
        <View style={styles.divider} />
        <FieldRow label="휴대폰 번호" value={profile.phone ? formatPhone(profile.phone) : ''} placeholder="적어 주세요" onPress={() => open('phone')} />
      </View>
      {saved && <Text accessibilityLiveRegion="polite" style={styles.saved}>{saved}</Text>}
      {avatarError && <Text accessibilityLiveRegion="polite" style={styles.failed}>{avatarError}</Text>}
      <Text style={styles.foot}>급여·계좌 같은 직원 정보는 매장 관리자가 고쳐요.</Text>
    </ScrollView>
    <ProfileFieldSheet field={field} initialValue={field ? profile[field] : ''} saving={saving} error={error}
      onClose={() => { setField(null); setError(null); }} onSave={value => { void save(value); }} />
  </SafeAreaView>;
}

function FieldRow({ label, value, placeholder, onPress }: { label: string; value: string; placeholder: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${value || '비어 있음'}`} accessibilityHint="눌러서 고쳐요" onPress={onPress}
    style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={[styles.rowValue, !value && styles.rowEmpty]} numberOfLines={1}>{value || placeholder}</Text>
    <AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} />
  </Pressable>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingBottom: 32, gap: 12 },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: 16 },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16 },
  accountIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  accountText: { flex: 1, minWidth: 0 },
  accountCaption: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  accountEmail: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56 },
  rowLabel: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  rowValue: { flex: 1, textAlign: 'right', fontFamily: Fonts.wantedRegular, fontSize: 16, color: Colors.gray700 },
  rowEmpty: { color: Colors.gray400 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: Colors.homeBorder },
  saved: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.positive, paddingHorizontal: 4 },
  failed: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.negative, paddingHorizontal: 4 },
  foot: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, paddingHorizontal: 4 },
  pressed: { opacity: 0.7 },
});
