/* design-system: DESIGN.md 모바일 공통 — 최소 버전보다 낮은 빌드에서 앱 대신 보이는 업데이트 안내(묶음 1-11). */
import { Linking, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { Type } from '../../constants/designTokens';
import { Fonts } from '../../constants/fonts';
import { AppIcon } from '../icons/AppIcon';
import { isStoreUrl } from '../services/appVersion';
import { Button } from './ui';

interface UpdateRequiredScreenProps {
  storeUrl: string;
}

export function UpdateRequiredScreen({ storeUrl }: UpdateRequiredScreenProps) {
  const openStore = () => {
    if (isStoreUrl(storeUrl)) void Linking.openURL(storeUrl).catch(() => { /* 스토어를 못 열면 화면에 그대로 둔다 */ });
  };
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.body}>
        <AppIcon name="download-outline" size={40} color={Colors.gray900} />
        <Text accessibilityRole="header" style={styles.title}>새 버전으로 업데이트해 주세요</Text>
        <Text style={styles.text}>지금 버전으로는 Rattle을 계속 쓸 수 없어요.{'\n'}스토어에서 업데이트한 뒤 다시 열어 주세요.</Text>
      </View>
      <View style={styles.footer}>
        <Button label="업데이트하기" onPress={openStore} testID="update-required-open-store" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.white },
  body: { flex: 1, justifyContent: 'center', paddingHorizontal: 28, gap: 14 },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.xl + 2, color: Colors.gray900, marginTop: 8 },
  text: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 23, color: Colors.gray600 },
  footer: { paddingHorizontal: 20, paddingBottom: 16 },
});
