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
      <strong>HOBBY DEMO · NO CLOUD STORAGE</strong>
      <span>
        Stories are restored only from this browser and the temporary Vercel instance. They can reset when
        it sleeps or another instance serves the request. Accounts, email, and durable uploads are unavailable.
      </span>
    </aside>
  );
}
