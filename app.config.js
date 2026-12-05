// app.json을 그대로 쓰고, Android 푸시(FCM) 설정 파일 경로만 환경변수에서 받는다.
// EAS에서는 파일 환경변수 GOOGLE_SERVICES_JSON이 경로를 주고, 로컬 빌드는 같은 환경변수에 로컬 파일 경로를 준다.
// 환경변수가 없으면 칸을 넣지 않는다(iOS 빌드·EAS Update·테스트는 이 파일 없이 돈다). 파일 내용과 경로는 저장소에 적지 않는다.
/** @param {{ config: import('expo/config').ExpoConfig }} context */
module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  if (!googleServicesFile) return config;
  return { ...config, android: { ...config.android, googleServicesFile } };
};
