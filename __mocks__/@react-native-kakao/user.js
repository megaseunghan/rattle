// Jest에는 카카오 네이티브 모듈이 없으므로 가짜 함수로 대신한다(실제 SDK 동작은 기기에서 확인).
module.exports = { login: jest.fn(), logout: jest.fn(() => Promise.resolve()) };
