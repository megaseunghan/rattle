/**
 * 푸시가 기대는 설정이 서로 맞는지 본다(앱 설정 파일, 서버 발송 함수, 설치된 expo-notifications).
 * 파일 내용만 읽는다. 빌드·원격 설정·실기기 수신은 보증하지 않는다.
 */
import * as fs from 'fs';
import * as path from 'path';
import appJson from '../../app.json';

jest.mock('../../lib/services/pushTokens', () => ({ registerPushToken: jest.fn(), unregisterPushToken: jest.fn() }));
import { BOARD_PUSH_CHANNEL, PUSH_NATIVE_MODULES } from '../../lib/push/pushNotifications';

const ROOT = path.resolve(__dirname, '../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
type AppConfig = { android?: Record<string, unknown>; plugins?: unknown[] };
const loadAppConfig = (): ((context: { config: AppConfig }) => AppConfig) => jest.requireActual('../../app.config.js');

describe('푸시 앱 설정', () => {
  const original = process.env.GOOGLE_SERVICES_JSON;
  afterEach(() => {
    if (original === undefined) delete process.env.GOOGLE_SERVICES_JSON;
    else process.env.GOOGLE_SERVICES_JSON = original;
  });

  it('app.json 플러그인에 expo-notifications가 있다', () => {
    const plugins = appJson.expo.plugins as unknown[];
    expect(plugins.some(plugin => plugin === 'expo-notifications' || (Array.isArray(plugin) && plugin[0] === 'expo-notifications'))).toBe(true);
  });

  it('환경변수가 없으면 app.json 설정을 그대로 쓴다', () => {
    delete process.env.GOOGLE_SERVICES_JSON;
    const config: AppConfig = { android: { package: 'com.example' }, plugins: ['expo-notifications'] };
    expect(loadAppConfig()({ config })).toBe(config);
  });

  it('환경변수가 있으면 Android FCM 설정 파일 경로만 더한다', () => {
    process.env.GOOGLE_SERVICES_JSON = '/tmp/example/google-services.json';
    const config: AppConfig = { android: { package: 'com.example' }, plugins: ['expo-notifications'] };
    expect(loadAppConfig()({ config })).toEqual({
      android: { package: 'com.example', googleServicesFile: '/tmp/example/google-services.json' }, plugins: ['expo-notifications'],
    });
    expect(config.android).toEqual({ package: 'com.example' });
  });

  it('FCM 설정 파일은 저장소에 올라가지 않는다', () => {
    expect(read('.gitignore').split('\n')).toContain('google-services.json');
  });
});

describe('서버·네이티브와 맞춘 값', () => {
  it('Android 채널 ID가 발송 함수가 보내는 값과 같다', () => {
    const declared = /export const BOARD_PUSH_CHANNEL = '([^']+)'/.exec(read('supabase/functions/board-push/handler.ts'));
    expect(declared?.[1]).toBe(BOARD_PUSH_CHANNEL);
  });

  it('미리 확인하는 네이티브 모듈 이름이 설치된 패키지가 실제로 찾는 이름이다', () => {
    const sources = ['node_modules/expo-notifications/build', 'node_modules/expo-application/build']
      .flatMap(dir => fs.readdirSync(path.join(ROOT, dir)).filter(name => name.endsWith('.js')).map(name => read(path.join(dir, name))))
      .join('\n');
    for (const name of [...PUSH_NATIVE_MODULES.common, ...PUSH_NATIVE_MODULES.android]) {
      expect(sources).toContain(`requireNativeModule('${name}')`);
    }
  });
});
