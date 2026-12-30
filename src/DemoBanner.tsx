import { useEffect, useState } from 'react';
import { subscribeDemo } from './demo';

const DISMISS_KEY = 'inkverse-demo-banner-dismissed';

function wasDismissed() {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * A clear, dismissible notice whenever /api/health reports demo mode.
 * Dismissing it only hides the notice for this browser tab's session.
 */
export default function DemoBanner() {
  const [demo, setDemo] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const alreadyDismissed = wasDismissed();
    setDismissed(alreadyDismissed);
    return subscribeDemo(active => setDemo(active && !alreadyDismissed));
  }, []);

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // The close action still works for this render if storage is unavailable.
    }
    setDismissed(true);
    setDemo(false);
  };

  if (!demo || dismissed) return null;

  return (
    <aside
      className="demo-banner"
      role="status"
      aria-live="polite"
      style={{ position: 'relative', paddingRight: 44 }}
    >
      <button
        type="button"
        className="demo-banner-close"
        onClick={dismiss}
        aria-label="Dismiss demo notice"
        title="Dismiss"
        style={{
          position: 'absolute',
          top: 10,
          right: 12,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 30,
          height: 30,
          padding: 0,
          border: 0,
          borderRadius: 6,
          background: 'transparent',
          color: 'inherit',
          fontSize: 26,
          lineHeight: 1,
          cursor: 'pointer',
        }}
      >
        ×
      </button>
      <strong>HOBBY DEMO · BROWSER COPY, NOT CLOUD STORAGE</strong>
      <span>
        Stories live in a shared temporary Vercel instance and a copy in this browser. Other visitors may
        see them, and edits can reset when it sleeps or another instance serves the request. Accounts,
        email, and durable uploads are unavailable.
      </span>
    </aside>
  );
}
