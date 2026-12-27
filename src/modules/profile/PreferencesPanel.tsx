import { useEffect, useState } from 'react';
import { Check, Palette, SlidersHorizontal, Type } from 'lucide-react';
import { Button, Field } from '../../ui';
import { profileApi, savePreferences, type Preferences } from './index';

/**
 * Preferences panel — the single place where the three saved preference groups
 * (appearance, reading, writing/dashboard) are edited. Everything here is
 * persisted server-side; `syncPreferences` mirrors the reader values into the
 * local storage keys the Discover reader already uses.
 */
export function PreferencesPanel({ notify }: { notify: (message: string, type?: string) => void }) {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    profileApi.preferences()
      .then(result => { setPreferences(result.preferences); setDraft(result.preferences); })
      .catch(problem => setError(problem?.message || 'Could not load preferences.'));
  }, []);

  if (error) return <section className="card account-card"><h3><SlidersHorizontal size={16} /> Preferences</h3><p className="account-message" role="alert">{error}</p></section>;
  if (!draft || !preferences) return <section className="card account-card"><h3><SlidersHorizontal size={16} /> Preferences</h3><p className="muted small">Loading your preferences…</p></section>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(preferences);
  const update = <K extends keyof Preferences>(group: K, value: Preferences[K]) => setDraft({ ...draft, [group]: value });

  const save = async () => {
    setBusy(true);
    try {
      const saved = await savePreferences(draft);
      setPreferences(saved);
      setDraft(saved);
      document.documentElement.dataset.theme = saved.theme;
      notify('Preferences saved.');
    } catch (problem: any) {
      notify(problem?.message || 'Could not save preferences.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card account-card prefs-card" aria-labelledby="preferences-heading">
      <h3 id="preferences-heading"><SlidersHorizontal size={16} /> Preferences</h3>
      <p className="muted small">Saved to your account, so they follow you to another device. The reader's own controls still override these locally.</p>

      <div className="prefs-group">
        <h4><Palette size={15} /> Appearance</h4>
        <div className="form-grid">
          <Field label="Interface theme">
            <select value={draft.theme} onChange={event => update('theme', event.target.value as Preferences['theme'])}>
              <option value="dark">Dark (default)</option>
              <option value="light">Light</option>
            </select>
          </Field>
        </div>
      </div>

      <div className="prefs-group">
        <h4><Type size={15} /> Reading</h4>
        <div className="form-grid">
          <Field label={`Font size — ${draft.reader.fontSize}px`}>
            <input type="range" min={14} max={30} step={1} value={draft.reader.fontSize} onChange={event => update('reader', { ...draft.reader, fontSize: Number(event.target.value) })} />
          </Field>
          <Field label={`Line height — ${draft.reader.lineHeight.toFixed(2)}`}>
            <input type="range" min={1.2} max={2.4} step={0.05} value={draft.reader.lineHeight} onChange={event => update('reader', { ...draft.reader, lineHeight: Number(event.target.value) })} />
          </Field>
          <Field label={`Reading width — ${draft.reader.measure}px`}>
            <input type="range" min={480} max={1100} step={20} value={draft.reader.measure} onChange={event => update('reader', { ...draft.reader, measure: Number(event.target.value) })} />
          </Field>
          <Field label="Typeface">
            <select value={draft.reader.fontFamily} onChange={event => update('reader', { ...draft.reader, fontFamily: event.target.value as Preferences['reader']['fontFamily'] })}>
              <option value="serif">Serif — literary</option>
              <option value="sans">Sans — modern</option>
            </select>
          </Field>
        </div>
      </div>

      <div className="prefs-group">
        <h4><Check size={15} /> Writing</h4>
        <div className="form-grid">
          <Field label="Daily word goal">
            <input type="number" min={100} max={10000} step={50} value={draft.writing.dailyGoal} onChange={event => update('writing', { ...draft.writing, dailyGoal: Number(event.target.value) })} />
          </Field>
          <Field label="Autosave">
            <select value={draft.writing.autosave ? 'on' : 'off'} onChange={event => update('writing', { ...draft.writing, autosave: event.target.value === 'on' })}>
              <option value="on">Keep saving as I write</option>
              <option value="off">Only save when I ask</option>
            </select>
          </Field>
        </div>
      </div>

      <div className="prefs-group">
        <h4>Dashboard sections</h4>
        <div className="prefs-toggles">
          {(Object.keys(draft.dashboard) as (keyof Preferences['dashboard'])[]).map(section => (
            <label className="check-row" key={section}>
              <input
                type="checkbox"
                checked={draft.dashboard[section]}
                onChange={event => update('dashboard', { ...draft.dashboard, [section]: event.target.checked })}
              />
              {section === 'continueWriting' ? 'Continue writing' : section.charAt(0).toUpperCase() + section.slice(1)}
            </label>
          ))}
        </div>
      </div>

      <div className="account-actions">
        <Button variant="primary" onClick={save} disabled={busy || !dirty}>{busy ? 'Saving…' : dirty ? 'Save preferences' : 'Saved'}</Button>
        {dirty && <Button onClick={() => setDraft(preferences)}>Discard changes</Button>}
      </div>
    </section>
  );
}
