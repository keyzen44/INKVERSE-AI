import { useEffect, useState } from 'react';
import { subscribeDemo } from './demo';

/**
 * A permanent, non-dismissible notice whenever /api/health reports demo mode.
 * It must never describe the browser snapshot as cloud persistence.
 */
export default function DemoBanner() {
  const [demo, setDemo] = useState(false);
  useEffect(() => subscribeDemo(setDemo), []);
  if (!demo) return null;
  return (
    <aside className="demo-banner" role="status" aria-live="polite">
      <strong>HOBBY DEMO · BROWSER COPY, NOT CLOUD STORAGE</strong>
      <span>
        Stories live in a shared temporary Vercel instance and a copy in this browser. Other visitors may
        see them, and edits can reset when it sleeps or another instance serves the request. Accounts,
        email, and durable uploads are unavailable.
      </span>
    </aside>
  );
}
