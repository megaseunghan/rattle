import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { requestPushPermission, syncPushToken, type PushPermission } from './pushNotifications';
import { dismissPushPrompt, shouldShowPushPrompt } from './pushPrompt';

export interface PushPromptState {
  visible: boolean;
  /** '알림 받기': OS 창을 띄우고, 허용되면 토큰 등록. 결과와 상관없이 카드는 닫힌다. */
  accept: () => Promise<PushPermission>;
  /** '나중에': 카드를 닫고 다시 띄우지 않는다. */
  later: () => Promise<void>;
}

/** 홈 안내 카드용. visible이 true일 때만 카드를 그린다. */
export function usePushPrompt(): PushPromptState {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let active = true;
    setVisible(false);
    if (!userId) return;
    void shouldShowPushPrompt(userId).then(show => { if (active) setVisible(show); });
    return () => { active = false; };
  }, [userId]);

  const accept = useCallback(async () => {
    setVisible(false);
    const permission = await requestPushPermission();
    if (permission === 'granted') void syncPushToken();
    // Android는 한 번 거절해도 OS 창을 다시 띄울 수 있는 상태로 남는다. 안내 카드는 다시 띄우지 않는다.
    else if (userId) await dismissPushPrompt(userId);
    return permission;
  }, [userId]);

  const later = useCallback(async () => {
    setVisible(false);
    if (userId) await dismissPushPrompt(userId);
  }, [userId]);

  return { visible, accept, later };
}
