/* design-system: 확정 시안 faq-v1 쓰기(2026-12-05) — 주제 칩(있는 주제 + '+ 새 주제' 그 자리 입력). 고른 칩은 연파랑 + 파란 테두리. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { FAQ_TOPIC_MAX } from '../../types/faq';

interface Props {
  topics: readonly string[];
  value: string;
  onChange: (name: string) => void;
  disabled?: boolean;
}

export function FaqTopicPicker({ topics, value, onChange, disabled }: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const name = draft.trim();

  function confirm() {
    if (!name) return;
    onChange(name);
    setAdding(false);
    setDraft('');
  }

  return <View style={styles.wrap}>
    <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="주제">
      {topics.map(topic => {
        const selected = topic === value;
        return <Pressable key={topic} accessibilityRole="radio" accessibilityLabel={topic} accessibilityState={{ selected, disabled: !!disabled }}
          disabled={disabled} onPress={() => onChange(topic)} style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}>
          <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{topic}</Text>
        </Pressable>;
      })}
      {!adding && <Pressable accessibilityRole="button" accessibilityLabel="새 주제 만들기" disabled={disabled} onPress={() => setAdding(true)}
        style={({ pressed }) => [styles.chip, styles.addChip, pressed && styles.pressed]}>
        <AppIcon name="add" size={16} color={Colors.action} accessible={false} />
        <Text style={[styles.chipText, styles.addText]}>새 주제</Text>
      </Pressable>}
    </View>
    {adding && <View style={styles.newTopic}>
      <TextInput style={styles.newInput} value={draft} onChangeText={setDraft} maxLength={FAQ_TOPIC_MAX} autoFocus placeholder="새 주제 이름"
        placeholderTextColor={Colors.gray400} accessibilityLabel="새 주제 이름" returnKeyType="done" onSubmitEditing={confirm} editable={!disabled} />
      <Pressable accessibilityRole="button" accessibilityLabel="새 주제 취소" onPress={() => { setAdding(false); setDraft(''); }} style={styles.textAction}>
        <Text style={styles.cancelText}>취소</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="새 주제 넣기" accessibilityState={{ disabled: !name }} disabled={!name} onPress={confirm} style={styles.textAction}>
        <Text style={[styles.okText, !name && styles.okDisabled]}>넣기</Text>
      </Pressable>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, borderRadius: 22, paddingHorizontal: 14, backgroundColor: Colors.white, flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1.5, borderColor: 'transparent' },
  chipSelected: { backgroundColor: Colors.tinted, borderColor: Colors.primary },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray600 },
  chipTextSelected: { color: Colors.action },
  addChip: { backgroundColor: 'transparent', borderWidth: 1, borderColor: Colors.gray300 },
  addText: { color: Colors.action },
  pressed: { opacity: 0.6 },
  newTopic: { flexDirection: 'row', alignItems: 'center', minHeight: 52, borderRadius: 14, backgroundColor: Colors.white, borderWidth: 1.5, borderColor: Colors.primary, paddingLeft: 16, paddingRight: 4 },
  newInput: { flex: 1, minWidth: 0, minHeight: 48, fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black, paddingVertical: 0 },
  textAction: { minHeight: 44, minWidth: 44, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray500 },
  okText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  okDisabled: { color: Colors.gray300 },
});
