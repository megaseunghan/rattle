/**
 * S36 비밀번호 바꾸기(확정 2026-12-03): '새 비밀번호'·'한 번 더' 라벨, 칸 아래 안내·오류(창 없음), 보기 버튼, 첫 칸 커서.
 * 소셜 로그인 계정은 비밀번호가 없어 회색 안내만 보인다. 역할 미리보기 중에는 저장하지 않는다.
 */
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { AppBar } from '../../lib/components/ui';
import { AppIcon } from '../../lib/icons/AppIcon';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useScopedWriteGuard } from '../../lib/hooks/useScopedWriteGuard';
import { updateUserPassword } from '../../lib/services/profile';
import { getErrorMessage } from '../../lib/utils/error';

const MIN_PASSWORD_LENGTH = 6;
const PROVIDER_NAMES: Record<string, string> = { kakao: '카카오', google: 'Google', apple: 'Apple' };

export default function PasswordScreen() {
  const { user } = useAuth();
  const provider = (user?.app_metadata?.provider as string | undefined) ?? 'email';
  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <AppBar title="비밀번호 바꾸기" onBack={() => router.back()} />
    {provider === 'email' ? <PasswordForm /> : <View style={styles.socialWrap}>
      <GrayNotice text={`${PROVIDER_NAMES[provider] ?? '소셜'}로 로그인한 계정은 비밀번호가 없어요. ${PROVIDER_NAMES[provider] ?? '해당'} 계정에서 관리해요.`} />
    </View>}
  </SafeAreaView>;
}

/** 다시 시도해도 풀리지 않는 서버 거절은 다음 행동을 알려 준다. */
const AUTH_ERROR_MESSAGES: Record<string, string> = {
  same_password: '지금 비밀번호와 다르게 적어 주세요.',
  weak_password: '더 길거나 섞인 비밀번호로 적어 주세요.',
  reauthentication_needed: '다시 로그인한 뒤 바꿔 주세요.',
};
function passwordErrorMessage(e: unknown): string {
  const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : '';
  return AUTH_ERROR_MESSAGES[code] ?? getErrorMessage(e, '비밀번호를 바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요.');
}

function PasswordForm() {
  const insets = useSafeAreaInsets();
  const canWrite = useScopedWriteGuard([]);
  const confirmInput = useRef<TextInput>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [shown, setShown] = useState({ next: false, confirm: false });
  const [touched, setTouched] = useState({ next: false, confirm: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const longEnough = newPw.length >= MIN_PASSWORD_LENGTH;
  const tooShort = touched.next && newPw.length > 0 && !longEnough;
  const mismatch = touched.confirm && confirmPw.length > 0 && confirmPw !== newPw;
  const canSubmit = longEnough && confirmPw.length > 0 && !saving;

  async function submit() {
    if (!canSubmit) return;
    if (confirmPw !== newPw) { setTouched({ next: true, confirm: true }); return; }
    setSaving(true); setError(null); setDone(false);
    try {
      if (!canWrite()) { setError('역할 미리보기 중에는 비밀번호를 바꿀 수 없어요.'); return; }
      await updateUserPassword(newPw);
      if (!mounted.current) return;
      setNewPw(''); setConfirmPw(''); setTouched({ next: false, confirm: false }); setDone(true);
    } catch (e: unknown) {
      if (mounted.current) setError(passwordErrorMessage(e));
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  return <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <PasswordField label="새 비밀번호" placeholder="새 비밀번호" value={newPw} autoFocus visible={shown.next} invalid={tooShort}
        onToggle={() => setShown(s => ({ ...s, next: !s.next }))} onBlur={() => setTouched(t => ({ ...t, next: true }))}
        onChangeText={text => { setNewPw(text); setDone(false); setError(null); }} onSubmitEditing={() => confirmInput.current?.focus()} returnKeyType="next" />
      {tooShort ? <Text style={[styles.hint, styles.err]}>6자 이상으로 적어 주세요</Text>
        : <View style={styles.hintRow}>
          {longEnough && <AppIcon name="checkmark" size={14} color={Colors.positive} accessible={false} />}
          <Text style={[styles.hintInline, longEnough && styles.ok]}>6자 이상</Text>
        </View>}
      <PasswordField inputRef={confirmInput} label="한 번 더" placeholder="같은 비밀번호" value={confirmPw} visible={shown.confirm} invalid={mismatch}
        onToggle={() => setShown(s => ({ ...s, confirm: !s.confirm }))} onBlur={() => setTouched(t => ({ ...t, confirm: true }))}
        onChangeText={text => { setConfirmPw(text); setDone(false); setError(null); }} onSubmitEditing={() => { void submit(); }} returnKeyType="done" />
      {mismatch && <Text style={[styles.hint, styles.err]}>위에 적은 비밀번호와 달라요</Text>}
      {error && <View style={styles.notice}><GrayNotice text={error} /></View>}
      {done && <Text accessibilityLiveRegion="polite" style={styles.done}>비밀번호를 바꿨어요</Text>}
    </ScrollView>
    <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canSubmit, busy: saving }} disabled={!canSubmit} onPress={() => { void submit(); }}
        style={({ pressed }) => [styles.button, !canSubmit && styles.off, pressed && styles.pressed]}>
        {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.buttonText}>비밀번호 바꾸기</Text>}
      </Pressable>
    </View>
  </KeyboardAvoidingView>;
}

interface PasswordFieldProps {
  label: string; placeholder: string; value: string; visible: boolean; invalid: boolean; autoFocus?: boolean;
  inputRef?: RefObject<TextInput | null>; returnKeyType: 'next' | 'done';
  onToggle: () => void; onBlur: () => void; onChangeText: (text: string) => void; onSubmitEditing: () => void;
}

function PasswordField({ label, placeholder, value, visible, invalid, autoFocus, inputRef, returnKeyType, onToggle, onBlur, onChangeText, onSubmitEditing }: PasswordFieldProps) {
  const [focused, setFocused] = useState(false);
  return <>
    <Text style={styles.label}>{label}</Text>
    <View style={[styles.field, focused && styles.fieldFocus, invalid && styles.fieldErr]}>
      <TextInput ref={inputRef} accessibilityLabel={label} value={value} placeholder={placeholder} placeholderTextColor={Colors.gray300}
        secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} textContentType="newPassword" autoComplete="new-password" autoFocus={autoFocus}
        onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); onBlur(); }} onChangeText={onChangeText}
        returnKeyType={returnKeyType} submitBehavior={returnKeyType === 'next' ? 'submit' : 'blurAndSubmit'} onSubmitEditing={onSubmitEditing} style={styles.input} />
      <Pressable accessibilityRole="button" accessibilityLabel={visible ? `${label} 가리기` : `${label} 보기`} onPress={onToggle} style={styles.eye} hitSlop={4}>
        <AppIcon name={visible ? 'eye-off-outline' : 'eye-outline'} size={20} color={Colors.gray500} accessible={false} />
      </Pressable>
    </View>
  </>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.white },
  flex: { flex: 1 },
  socialWrap: { paddingHorizontal: Spacing.screenX, paddingTop: 8 },
  scroll: { paddingHorizontal: 24, paddingBottom: 24 },
  label: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600, marginTop: 20 },
  field: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: Colors.gray300 },
  fieldFocus: { borderBottomWidth: 2, borderBottomColor: Colors.action },
  fieldErr: { borderBottomWidth: 2, borderBottomColor: Colors.negative },
  input: { flex: 1, minHeight: 48, paddingVertical: 8, fontFamily: Fonts.wantedMedium, fontSize: 18, color: Colors.black },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 8 },
  hintInline: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  ok: { color: Colors.positive },
  err: { color: Colors.negative },
  notice: { marginTop: 16 },
  done: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.positive, marginTop: 16 },
  bottom: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 16 },
  button: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  off: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
