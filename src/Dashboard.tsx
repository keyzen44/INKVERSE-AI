import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight, Bell, BookHeart, BookOpen, Bookmark, Check, Compass, Feather, Globe2, Mountain,
  Plus, Sparkles, Target, Users,
} from 'lucide-react';
import { relativeDate } from './api';
import './dashboard.css';
import type { View } from './types';
import { Button, Field, Modal } from './ui';
import { homeApi, type DashboardPayload } from './modules/home';
import { notificationsApi } from './modules/notifications';
import { syncPreferences } from './modules/profile';
import { writerApi } from './modules/writer';

export interface DashboardProps {
  /** Signed-in user, or null when the visitor is anonymous. */
  user: { id: string; name: string; penName?: string; role?: string } | null;
  /** True when the server runs in multi-user account mode. */
  accountMode: boolean;
  onNavigate: (view: View) => void;
  onOpenStory: (id: string) => void;
  onOpenChapter: (novelId: string, chapterId: string | null) => void;
  onReadStory: (novelId: string, chapterId?: string | null) => void;
  onStoryCreated: (id: string) => void;
  onSignIn: () => void;
  notify: (message: string, type?: string) => void;
}

const GENRES = ['Fantasy', 'Science fiction', 'Mystery', 'Romance', 'Literary fiction', 'Thriller', 'Horror', 'Historical'];

const roleLabel = (role?: string) => role === 'reader' ? 'Reader' : role === 'writer' ? 'Writer' : 'Writer + Reader';

const firstName = (name?: string) => (name || 'Storyteller').trim().split(/\s+/)[0];

function GoalRing({ goal, remaining }: { goal: number; remaining: number }) {
  const done = Math.max(0, goal - remaining);
  const ratio = goal > 0 ? Math.min(1, done / goal) : 0;
  const circumference = 2 * Math.PI * 42;
  return (
    <div className="dash-goal" aria-label={`Daily goal: ${done} of ${goal} words`}>
      <svg viewBox="0 0 100 100" role="img" aria-hidden="true">
        <circle className="dash-goal-track" cx="50" cy="50" r="42" />
        <circle className="dash-goal-fill" cx="50" cy="50" r="42" strokeDasharray={`${circumference * ratio} ${circumference}`} />
      </svg>
      <div>
        <strong>{done.toLocaleString()}</strong>
        <span>of {goal.toLocaleString()} words today</span>
        <small>{remaining > 0 ? `${remaining.toLocaleString()} to go` : 'Goal reached'}</small>
      </div>
    </div>
  );
}

function Panel({ id, icon: Icon, title, action, children }: { id: string; icon: any; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="dash-panel" aria-labelledby={`dash-${id}`}>
      <header>
        <h2 id={`dash-${id}`}><Icon size={17} strokeWidth={1.8} aria-hidden="true" />{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function Skeleton() {
  return (
    <div className="dash dash-loading" aria-busy="true" role="status">
      <div className="dash-skeleton hero" />
      <div className="dash-skeleton-row">
        {[0, 1, 2, 3].map(key => <div className="dash-skeleton tile" key={key} />)}
      </div>
      <div className="dash-skeleton-grid">
        {[0, 1, 2, 3].map(key => <div className="dash-skeleton panel" key={key} />)}
      </div>
      <span className="visually-hidden">Loading your dashboard…</span>
    </div>
  );
}

export default function Dashboard({ user, accountMode, onNavigate, onOpenStory, onOpenChapter, onReadStory, onStoryCreated, onSignIn, notify }: DashboardProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState({ title: '', genre: GENRES[0] });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await homeApi.dashboard();
      setData(payload);
      syncPreferences(payload.preferences);
    } catch (problem: any) {
      setError(problem?.message || 'Could not load your dashboard.');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user || !accountMode) load(); }, [load, user, accountMode]);

  const createStory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.title.trim()) { notify('Give your story a title first.', 'error'); return; }
    setBusy(true);
    try {
      const story = await writerApi.create({ title: draft.title.trim(), genre: draft.genre });
      setCreateOpen(false);
      setDraft({ title: '', genre: GENRES[0] });
      notify('Story created. Opening your writing studio.');
      onStoryCreated(story.id);
      await load();
    } catch (problem: any) {
      notify(problem?.message || 'Could not create the story.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const markAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setData(current => current ? { ...current, notifications: { ...current.notifications, unread: 0, latest: current.notifications.latest.map(item => ({ ...item, read: true })) }, empty: { ...current.empty, notifications: true } } : current);
      notify('Notifications marked as read.');
    } catch (problem: any) {
      notify(problem?.message || 'Could not update notifications.', 'error');
    }
  };

  if (!user && accountMode) {
    return (
      <section className="dash dash-guest">
        <div className="dash-guest-card">
          <span className="dash-guest-icon"><Sparkles size={22} /></span>
          <h1>Sign in to open your dashboard</h1>
          <p>Your stories, characters, reading list and journal stay attached to your account — and only you can open them.</p>
          <div className="dash-hero-actions">
            <Button variant="primary" icon={ArrowRight} onClick={onSignIn}>Sign in or create an account</Button>
            <Button icon={Globe2} onClick={() => onNavigate('reader')}>Browse public stories</Button>
          </div>
        </div>
      </section>
    );
  }

  if (loading && !data) return <Skeleton />;

  if (error && !data) {
    return (
      <section className="dash">
        <div className="dash-error" role="alert">
          <h1>Your dashboard could not load</h1>
          <p>{error}</p>
          <Button variant="primary" onClick={load}>Try again</Button>
        </div>
      </section>
    );
  }

  if (!data) return <Skeleton />;

  const { continueWriting, stats, characters, worlds, reading, journal, notifications, preferences } = data;
  const greetingName = firstName(data.user.penName || data.user.name || user?.name);
  const sections = preferences.dashboard;

  return (
    <section className="dash">
      <header className="dash-hero">
        <div className="dash-hero-copy">
          <p className="dash-eyebrow"><Sparkles size={14} aria-hidden="true" />{data.greeting}, {greetingName}</p>
          <h1>Everything you are writing, in one place.</h1>
          <p className="dash-sub">
            {stats.stories > 0
              ? `${stats.stories} ${stats.stories === 1 ? 'story' : 'stories'} · ${stats.words.toLocaleString()} words · ${stats.characters} characters · ${stats.worlds} world entries`
              : 'Your workspace is ready. Start a story and Inkverse will keep its characters, worlds and memory connected.'}
            <span className="dash-preference" title="Writer/Reader/Both is a preference you can change at any time — it never limits what you can do.">
              {roleLabel(data.user.role)}
            </span>
          </p>
          <div className="dash-hero-actions">
            {continueWriting ? (
              <Button variant="primary" icon={Feather} onClick={() => onOpenChapter(continueWriting.novelId, continueWriting.chapterId)}>
                Continue “{continueWriting.novelTitle}”
              </Button>
            ) : (
              <Button variant="primary" icon={Feather} onClick={() => { setDraft({ title: '', genre: GENRES[0] }); setCreateOpen(true); }}>Start your first story</Button>
            )}
            <Button icon={Plus} onClick={() => { setDraft({ title: '', genre: GENRES[0] }); setCreateOpen(true); }}>New story</Button>
            <Button icon={Compass} onClick={() => onNavigate('reader')}>Discover stories</Button>
          </div>
        </div>
        {continueWriting ? <GoalRing goal={continueWriting.dailyGoal} remaining={continueWriting.remaining} /> : (
          <div className="dash-goal dash-goal-empty">
            <Target size={22} aria-hidden="true" />
            <div><strong>Daily goal</strong><span>{preferences.writing.dailyGoal.toLocaleString()} words</span><small>Set your own in Account → Preferences</small></div>
          </div>
        )}
      </header>

      <div className="dash-stats" role="list" aria-label="Workspace totals">
        {[
          { label: 'Stories', value: stats.stories, hint: 'Novels in your workspace' },
          { label: 'Words written', value: stats.words, hint: 'Across every chapter' },
          { label: 'Chapters', value: stats.chapters, hint: 'Drafted or published' },
          { label: 'Characters', value: stats.characters, hint: 'In the Character Lab' },
          { label: 'World entries', value: stats.worlds, hint: 'Lore, places, 3D worlds' },
          { label: 'Journal streak', value: journal.streak, hint: 'Consecutive days' },
        ].map(item => (
          <div className="dash-stat" role="listitem" key={item.label}>
            <strong>{item.value.toLocaleString()}</strong>
            <span>{item.label}</span>
            <small>{item.hint}</small>
          </div>
        ))}
      </div>

      {continueWriting && (
        <Panel id="continue" icon={Feather} title="Continue writing" action={<button type="button" className="dash-link" onClick={() => onNavigate('writing')}>Open writing studio <ArrowRight size={14} aria-hidden="true" /></button>}>
          <button type="button" className="dash-continue" onClick={() => onOpenChapter(continueWriting.novelId, continueWriting.chapterId)}>
            <span className="dash-continue-mark" aria-hidden="true"><Feather size={18} /></span>
            <span className="dash-continue-copy">
              <strong>{continueWriting.novelTitle}</strong>
              <span>{continueWriting.chapters === 0 ? 'No chapters yet — start the manuscript' : `${continueWriting.chapterTitle} · chapter ${continueWriting.chapterNumber} of ${Math.max(continueWriting.chapters, continueWriting.chapterNumber)}`}</span>
              <small>{continueWriting.words.toLocaleString()} words{continueWriting.updated ? ` · edited ${relativeDate(continueWriting.updated)}` : ''}</small>
            </span>
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </Panel>
      )}

      <div className="dash-quick" role="list" aria-label="Quick creation actions">
        {[
          { label: 'New chapter', hint: 'Continue the manuscript', icon: Feather, run: () => continueWriting ? onOpenChapter(continueWriting.novelId, null) : onNavigate('writing') },
          { label: 'Add a character', hint: 'Character Lab', icon: Users, run: () => onNavigate('characters') },
          { label: 'Build a world', hint: '3D world builder', icon: Mountain, run: () => onNavigate('worlds3d') },
          { label: 'Write in your journal', hint: journal.count > 0 ? `${journal.count} private ${journal.count === 1 ? 'entry' : 'entries'}` : 'Private by default', icon: BookHeart, run: () => onNavigate('journal') },
        ].map(action => (
          <button type="button" role="listitem" key={action.label} className="dash-quick-item" onClick={action.run}>
            <span aria-hidden="true"><action.icon size={18} /></span>
            <strong>{action.label}</strong>
            <small>{action.hint}</small>
          </button>
        ))}
      </div>

      <div className="dash-grid">
        <Panel id="stories" icon={BookOpen} title="Recently opened stories" action={<button type="button" className="dash-link" onClick={() => onNavigate('overview')}>All projects <ArrowRight size={14} aria-hidden="true" /></button>}>
          {data.recentStories.length === 0 ? (
            <div className="dash-empty">
              <p>No stories yet. Your first chapter is one click away.</p>
              <Button icon={Plus} onClick={() => { setDraft({ title: '', genre: GENRES[0] }); setCreateOpen(true); }}>Create a story</Button>
            </div>
          ) : (
            <ul className="dash-list">
              {data.recentStories.map(story => (
                <li key={story.id}>
                  <button type="button" className="dash-row" onClick={() => onOpenStory(story.id)}>
                    {story.cover ? <img src={story.cover} alt="" width={40} height={54} loading="lazy" /> : <span className="dash-cover-fallback" aria-hidden="true"><BookOpen size={17} /></span>}
                    <span className="dash-row-copy">
                      <strong>{story.title}</strong>
                      <small>{story.genre || 'Uncategorised'} · {story.chapters} {story.chapters === 1 ? 'chapter' : 'chapters'} · {story.words.toLocaleString()} words</small>
                    </span>
                    <span className={`dash-visibility ${story.published ? 'public' : 'private'}`}>{story.published ? 'Public' : 'Private'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {sections.characters && (
          <Panel id="characters" icon={Users} title="Character projects" action={<button type="button" className="dash-link" onClick={() => onNavigate('characters')}>Character Lab <ArrowRight size={14} aria-hidden="true" /></button>}>
            {characters.recent.length === 0 ? (
              <div className="dash-empty">
                <p>{characters.count === 0 ? 'No characters yet. Build someone your readers will remember.' : 'Open the Character Lab to keep developing your cast.'}</p>
                <Button icon={Users} onClick={() => onNavigate('characters')}>Open Character Lab</Button>
              </div>
            ) : (
              <ul className="dash-list">
                {characters.recent.map(character => (
                  <li key={`${character.novelId}-${character.id}`}>
                    <button type="button" className="dash-row" onClick={() => onNavigate('characters')}>
                      {character.avatar ? <img className="dash-avatar" src={character.avatar} alt="" width={36} height={36} loading="lazy" /> : <span className="dash-avatar-fallback" aria-hidden="true">{character.name.slice(0, 1).toUpperCase()}</span>}
                      <span className="dash-row-copy">
                        <strong>{character.name}</strong>
                        <small>{character.role || 'Character'} · {character.novelTitle}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {sections.worlds && (
          <Panel id="worlds" icon={Mountain} title="World-building projects" action={<button type="button" className="dash-link" onClick={() => onNavigate('worlds3d')}>World builder <ArrowRight size={14} aria-hidden="true" /></button>}>
            {worlds.recent.length === 0 ? (
              <div className="dash-empty">
                <p>{worlds.count === 0 ? 'No worlds yet. Shape the places your story happens in.' : 'Your lore is saved — open the World Builder to continue it.'}</p>
                <Button icon={Mountain} onClick={() => onNavigate('worlds3d')}>Build a world</Button>
              </div>
            ) : (
              <ul className="dash-list">
                {worlds.recent.map(world => (
                  <li key={`${world.novelId}-${world.id}`}>
                    <button type="button" className="dash-row" onClick={() => onNavigate(world.kind === '3D world' ? 'worlds3d' : 'world')}>
                      <span className="dash-avatar-fallback world" aria-hidden="true"><Mountain size={16} /></span>
                      <span className="dash-row-copy">
                        <strong>{world.name}</strong>
                        <small>{world.kind} · {world.novelTitle}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {sections.reading && (
          <Panel id="reading" icon={Globe2} title="Reading history" action={<button type="button" className="dash-link" onClick={() => onNavigate('reader')}>Discover <ArrowRight size={14} aria-hidden="true" /></button>}>
            {reading.history.length === 0 ? (
              <div className="dash-empty">
                <p>You have not opened a public story yet.</p>
                <Button icon={Globe2} onClick={() => onNavigate('reader')}>Browse stories</Button>
              </div>
            ) : (
              <ul className="dash-list">
                {reading.history.map(item => (
                  <li key={`read-${item.novelId}`}>
                    <button type="button" className="dash-row" onClick={() => onReadStory(item.novelId, item.chapterId)}>
                      {item.cover ? <img src={item.cover} alt="" width={40} height={54} loading="lazy" /> : <span className="dash-cover-fallback" aria-hidden="true"><BookOpen size={17} /></span>}
                      <span className="dash-row-copy">
                        <strong>{item.title}</strong>
                        <small>{item.author}{item.chapterTitle ? ` · ${item.chapterTitle}` : ''}</small>
                        <span className="dash-progress" aria-hidden="true"><i style={{ width: `${item.progress}%` }} /></span>
                      </span>
                      <span className="dash-progress-value">{item.progress}%</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {sections.saved && (
          <Panel id="saved" icon={Bookmark} title="Saved stories" action={<button type="button" className="dash-link" onClick={() => onNavigate('reader')}>Library <ArrowRight size={14} aria-hidden="true" /></button>}>
            {reading.saved.length === 0 ? (
              <div className="dash-empty">
                <p>Bookmark a story in Discover and it appears here.</p>
                <Button icon={Bookmark} onClick={() => onNavigate('reader')}>Find something to save</Button>
              </div>
            ) : (
              <ul className="dash-list">
                {reading.saved.map(item => (
                  <li key={`saved-${item.novelId}`}>
                    <button type="button" className="dash-row" onClick={() => onReadStory(item.novelId, item.chapterId)}>
                      <span className="dash-avatar-fallback saved" aria-hidden="true"><Bookmark size={16} /></span>
                      <span className="dash-row-copy">
                        <strong>{item.title}</strong>
                        <small>{item.author}{item.collection ? ` · ${item.collection}` : ''}</small>
                      </span>
                      <Check size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {sections.journal && (
          <Panel id="journal" icon={BookHeart} title="Private journal" action={<button type="button" className="dash-link" onClick={() => onNavigate('journal')}>Open journal <ArrowRight size={14} aria-hidden="true" /></button>}>
            <div className="dash-journal">
              <div className="dash-journal-stats">
                <strong>{journal.streak}</strong><span>day streak</span>
                <small>{journal.thisWeek} this week · {journal.count} total</small>
              </div>
              {journal.latest ? (
                <button type="button" className="dash-journal-latest" onClick={() => onNavigate('journal')}>
                  <strong>{journal.latest.title}</strong>
                  <small>{journal.latest.date ? relativeDate(journal.latest.date) : 'Just now'}{journal.latest.mood ? ` · ${journal.latest.mood}` : ''} · {journal.latest.privacy}</small>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ) : (
                <div className="dash-empty compact">
                  <p>Only you can read what you write here.</p>
                  <Button icon={BookHeart} onClick={() => onNavigate('journal')}>Write the first entry</Button>
                </div>
              )}
            </div>
          </Panel>
        )}

        {sections.notifications && (
          <Panel id="notifications" icon={Bell} title="Notifications" action={notifications.unread > 0 ? <button type="button" className="dash-link" onClick={markAllRead}>Mark all read</button> : <span className="dash-muted">{notifications.unread === 0 ? 'All caught up' : ''}</span>}>
            {notifications.latest.length === 0 ? (
              <div className="dash-empty">
                <p>No notifications yet. Followers and scheduled releases show up here.</p>
              </div>
            ) : (
              <ul className="dash-notifications">
                {notifications.latest.map(item => (
                  <li key={item.id} className={item.read ? 'read' : 'unread'}>
                    <span className="dash-notification-dot" aria-hidden="true" />
                    <span>
                      <strong>{item.message}</strong>
                      <small>{item.created ? relativeDate(item.created) : 'Just now'}{item.read ? '' : ' · unread'}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>

      <footer className="dash-footer">
        <p>{accountMode ? 'Signed in as ' : 'Local workspace · '}{data.user.email || greetingName}</p>
        <div>
          <Button icon={Users} onClick={() => onNavigate('account')}>Account & preferences</Button>
          {stats.stories > 0 && <Button icon={Feather} onClick={() => onNavigate('overview')}>Enter workspace</Button>}
        </div>
      </footer>

      {createOpen && (
        <Modal title="Create a new story" subtitle="You can rename it, change its genre and add branches any time." onClose={() => setCreateOpen(false)}>
          <form className="dash-create" onSubmit={createStory}>
            <Field label="Story title"><input autoFocus value={draft.title} maxLength={120} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="The Lantern That Remembered" /></Field>
            <Field label="Genre">
              <select value={draft.genre} onChange={event => setDraft({ ...draft, genre: event.target.value })}>
                {GENRES.map(genre => <option key={genre} value={genre}>{genre}</option>)}
              </select>
            </Field>
            <div className="dash-create-actions">
              <Button type="submit" variant="primary" loading={busy}>Create story</Button>
              <Button type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
