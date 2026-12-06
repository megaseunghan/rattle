/* design-system: 게시판 2차 설계 5-2(2026-12-06) — 글·댓글 신고 시트: 사유 고르기 + 자세한 내용(선택, '기타'면 필수) + 신고하기. */
import { useEffect, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';
import { Button } from '../ui/Button';
import { ChoiceList, type ChoiceOption } from '../question-flow/ChoiceList';
import { getErrorMessage } from '../../utils/error';
import { BOARD_REPORT_DETAIL_MAX, BOARD_REPORT_REASON_LABELS, type BoardReportReason } from '../../types/board';

const REASONS: readonly BoardReportReason[] = ['abuse', 'privacy', 'spam', 'other'];
const OPTIONS: readonly ChoiceOption<BoardReportReason>[] = REASONS.map(value => ({ value, title: BOARD_REPORT_REASON_LABELS[value] }));
const QUESTION = '어떤 점이 문제인가요?';
/** iOS는 시트가 내려가는 중에 알림 창을 못 띄운다(글 보기 ⋯ 메뉴와 같은 간격). */
const ALERT_AFTER_CLOSE_MS = Platform.OS === 'ios' ? 350 : 0;

interface Props {
  visible: boolean;
  onClose: () => void;
  /** 사유와 다듬은 내용을 보낸다. 실패하면 던진다(시트는 열린 채로 안내한다). */
  onSubmit: (reason: BoardReportReason, detail: string) => Promise<unknown>;
}

export function BoardReportSheet({ visible, onClose, onSubmit }: Props) {
  const [reason, setReason] = useState<BoardReportReason | null>(null);
  const [detail, setDetail] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 다시 열면 비운다.
  useEffect(() => {
    if (!visible) return;
    setReason(null); setDetail(''); setError(null); setSending(false);
  }, [visible]);

  const trimmed = detail.trim();
  const canSubmit = reason !== null && (reason !== 'other' || trimmed.length > 0) && !sending;
  // 적은 글이 있을 때만 닫기 전에 묻는다(사유만 고른 것은 다시 고르면 된다).
  const dirty = !sending && trimmed.length > 0;

  async function submit() {
    if (!canSubmit || !reason) return;
    setSending(true); setError(null);
    try {
      await onSubmit(reason, trimmed);
      onClose();
      // 이미 신고한 대상이어도 같은 안내를 띄운다.
      setTimeout(() => Alert.alert('신고했어요', '확인한 뒤 필요한 조치를 할게요.'), ALERT_AFTER_CLOSE_MS);
    } catch (failure) {
      setError(getErrorMessage(failure, '신고하지 못했어요. 다시 시도해 주세요.'));
    } finally { setSending(false); }
  }

  const footer = <View style={styles.footer}>
    {error && <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label="신고하기" onPress={() => { void submit(); }} disabled={!canSubmit} loading={sending} />
  </View>;

  return <TitledSheet visible={visible} title="신고하기" onClose={onClose} dirty={dirty} footer={footer}>
    <Text style={styles.question}>{QUESTION}</Text>
    {/* 선택지의 고른 줄 바탕은 글자보다 14만큼 넓다. 시트 본문(스크롤)이 그 바깥을 잘라 내므로 안쪽으로 들여 둔다(입력칸 글자와 같은 줄). */}
    <View style={styles.choices}>
      <ChoiceList label={QUESTION} options={OPTIONS} value={reason} onChange={setReason} disabled={sending} />
    </View>
    <TextInput style={styles.input} value={detail} onChangeText={setDetail} multiline maxLength={BOARD_REPORT_DETAIL_MAX} editable={!sending}
      placeholder={reason === 'other' ? '어떤 점이 문제인지 적어 주세요' : '자세한 내용을 적어 주세요(선택)'} placeholderTextColor={Colors.gray400}
      accessibilityLabel="자세한 내용" textAlignVertical="top" />
  </TitledSheet>;
}

const styles = StyleSheet.create({
  question: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray700 },
  choices: { paddingHorizontal: 14 },
  input: {
    minHeight: 96, maxHeight: 160, marginTop: 12, marginBottom: 8, borderRadius: 14, backgroundColor: Colors.gray100,
    paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 22, color: Colors.black,
  },
  footer: { paddingTop: 8, gap: 8 },
  error: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.negative },
});
