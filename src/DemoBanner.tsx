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
 * A dismissible notice whenever /api/health reports demo mode.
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
      // Dismissal still works for the current render if storage is unavailable.
    }
    setDismissed(true);
    setDemo(false);
  };

  if (!demo || dismissed) return null;

  return (
    <aside className="demo-banner" role="status" aria-live="polite">
      <button
        type="button"
        className="demo-banner-close"
        onClick={dismiss}
        aria-label="Close demo notice"
        title="Close"
      >
        <span aria-hidden="true">×</span>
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
