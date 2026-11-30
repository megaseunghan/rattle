import { Redirect } from 'expo-router';

/** 마이페이지는 하단 '내 근무' 탭(근무)과 더보기 탭(이름·계정)으로 나뉘었다(DESIGN.md 2026-11-30). 예전 링크는 내 근무 탭으로 보낸다. */
export default function MyPageRedirect() {
  return <Redirect href={{ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } }} />;
}
