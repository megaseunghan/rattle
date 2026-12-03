/**
 * S33 내 정보 항목 시트(확정 2026-12-03): 이름 또는 휴대폰 번호 하나만 고친다. 첫 칸에 바로 커서, 저장하면 그 항목만 저장.
 * 저장 실패는 시트 안 회색 안내로 알리고 적은 값을 그대로 둔다(창 없음).
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';
import { GrayNotice } from '../notifications/GrayNotice';
import { formatPhone } from '../join/joinQuestions';

export type ProfileField = 'name' | 'phone';

const FIELD_COPY: Record<ProfileField, { title: string; description: string; placeholder: string }> = {
  name: { title: '이름', description: '내 계정에 쓰는 이름이에요.', placeholder: '이름' },
  phone: { title: '휴대폰 번호', description: '매장 관리자에게만 보여요.', placeholder: '010-0000-0000' },
};

export interface ProfileFieldSheetProps {
  field: ProfileField | null;
  initialValue: string;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (value: string) => void;
}

export function ProfileFieldSheet({ field, initialValue, saving, error, onClose, onSave }: ProfileFieldSheetProps) {
  const [value, setValue] = useState(initialValue);
  useEffect(() => { if (field) setValue(field === 'phone' ? formatPhone(initialValue) : initialValue); }, [field, initialValue]);
  const copy = field ? FIELD_COPY[field] : null;
  const trimmed = value.trim();
  const isPhone = field === 'phone';
  const nameMissing = field === 'name' && !trimmed;
  // 휴대폰 번호는 비우면 지우고, 적으면 직원 정보와 같은 규칙으로 확인한다.
  const unchanged = trimmed === (isPhone ? formatPhone(initialValue) : initialValue.trim());
  // 예전 형식으로 저장된 번호는 고치기 전까지 오류로 보이지 않게 한다.
  const phoneInvalid = isPhone && !unchanged && !!trimmed && !/^01[016789]\d{7,8}$/.test(trimmed.replace(/\D/g, ''));
  const canSave = !!field && !saving && !nameMissing && !phoneInvalid && !unchanged;
  const submit = () => { if (canSave) onSave(trimmed); };

  return <TitledSheet visible={!!field} title={copy?.title ?? ''} onClose={() => { if (!saving) onClose(); }}>
    {copy && <>
      <Text style={styles.description}>{copy.description}</Text>
      <TextInput autoFocus accessibilityLabel={copy.title} value={value} placeholder={copy.placeholder} placeholderTextColor={Colors.gray400}
        onChangeText={text => setValue(isPhone ? formatPhone(text) : text)} editable={!saving} style={styles.input}
        keyboardType={isPhone ? 'phone-pad' : 'default'} textContentType={isPhone ? 'telephoneNumber' : 'name'} autoComplete={isPhone ? 'tel' : 'name'}
        maxLength={isPhone ? 13 : 30} returnKeyType="done" onSubmitEditing={submit} />
      {isPhone && <Text style={styles.hint}>숫자만 적으면 - 는 자동으로 들어가요.</Text>}
      {nameMissing && <Text style={styles.error}>이름을 적어 주세요</Text>}
      {phoneInvalid && <Text style={styles.error}>휴대폰 번호를 끝까지 적어 주세요</Text>}
      {error && <View style={styles.notice}><GrayNotice text={error} /></View>}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={saving} onPress={onClose} style={({ pressed }) => [styles.button, styles.secondary, pressed && styles.pressed]}>
          <Text style={styles.secondaryText}>닫기</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`${copy.title} 저장하기`} accessibilityState={{ disabled: !canSave, busy: saving }} disabled={!canSave}
          onPress={submit} style={({ pressed }) => [styles.button, styles.primary, !canSave && styles.off, pressed && styles.pressed]}>
          {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.primaryText}>저장하기</Text>}
        </Pressable>
      </View>
    </>}
  </TitledSheet>;
}

const styles = StyleSheet.create({
  description: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  input: {
    marginTop: 12, minHeight: 48, borderBottomWidth: 2, borderBottomColor: Colors.action, paddingVertical: 8,
    fontFamily: Fonts.wantedMedium, fontSize: 18, color: Colors.black,
  },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 8 },
  error: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.negative, marginTop: 8 },
  notice: { marginTop: 12 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 20, marginBottom: 8 },
  button: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  off: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
