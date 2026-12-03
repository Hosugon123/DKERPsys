import { awaitRemotePushIdle, hasPendingRemotePush, refreshRemoteBundleNow, retryPendingRemotePush } from './remoteSyncHub';
import { hasUnsavedWork } from '../lib/unsavedWorkGuard';

export const REMOTE_FOREGROUND_REFRESH_MS = 30_000;

/** iOS can resume via visibility, focus or BFCache; none is sufficient on its own. */
export function startRemoteSyncLifecycle(): () => void {
  let running = false;
  let stopped = false;
  const refresh = async () => {
    if (stopped || running || document.visibilityState !== 'visible' || hasUnsavedWork()) return;
    running = true;
    try {
      if (hasPendingRemotePush()) await retryPendingRemotePush();
      else await refreshRemoteBundleNow('更新跨裝置訂單資料');
    } catch {
      // The sync hub retains the retry journal and reports its error status.
      // Do not turn a transient retry failure into an unhandled event rejection.
    } finally {
      running = false;
    }
  };
  const onVisible = () => {
    if (document.visibilityState === 'hidden') void awaitRemotePushIdle();
    else void refresh();
  };
  const onPageHide = () => { void awaitRemotePushIdle(); };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('online', refresh);
  window.addEventListener('pagehide', onPageHide);
  const timer = window.setInterval(refresh, REMOTE_FOREGROUND_REFRESH_MS);
  void refresh();
  return () => {
    stopped = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pageshow', refresh);
    window.removeEventListener('online', refresh);
    window.removeEventListener('pagehide', onPageHide);
  };
}
