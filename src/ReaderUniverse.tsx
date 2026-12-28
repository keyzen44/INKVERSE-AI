import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Clock3, Flame, History, ListPlus, LoaderCircle, Maximize2, Minimize2, Share2, Star, Trash2, UserPlus, Users } from 'lucide-react';
import { api } from './api';
import { parseReaderDiscovery, parseReaderFollowing } from './readerCatalog';
import { Badge, Button, Field } from './ui';

interface UniverseStory {
  id: string;
  title: string;
  genre: string;
  genres?: string[];
  description?: string;
  shortDescription?: string;
  cover?: string;
  author: string;
  authorId?: string | null;
  chapters: number;
  likes: number;
  manga?: number;
  rating?: { average: number | null; count: number };
  readers?: number;
  latestChapter?: { id: string; number: number; title: string; updated?: string | null } | null;
  reason?: string;
}
interface Discovery {
  total: number;
  featured: UniverseStory[];
  trending: UniverseStory[];
  recent: UniverseStory[];
  categories: { name: string; count: number }[];
  popularAuthors: { id: string | null; name: string; bio?: string; followers: number; stories: number; likes: number; readers?: number; rating?: { average: number | null; count: number }; novels: UniverseStory[] }[];
  recommendations: UniverseStory[];
}
interface HistoryItem { id: string; novelId: string; chapterId: string; progress: number | null; readAt: string | null; story: UniverseStory; chapter: { id: string; number: number; title: string }; }
interface ReadingList { id: string; name: string; description?: string; count: number; stories: UniverseStory[]; updatedAt?: string | null; }
interface FollowingAuthor { id: string; name: string; bio?: string; followers: number; novels: UniverseStory[]; }
interface FollowingFeed { following: number; authors: FollowingAuthor[]; feed: UniverseStory[]; }
interface RatingSummary { average: number | null; count: number; distribution?: Record<string, number>; mine?: number | null; }
interface CommunityItem { id: string; author: string; type: string; text?: string; rating?: number; created?: string; }
interface StoryRef { id: string; title: string; author?: string; authorId?: string | null; chapters: number | { id: string }[]; genre: string; }

const coverOf = (story: { cover?: string; title: string }) => story.cover || '/assets/cover.jpg';
const chapterCount = (story: UniverseStory) => typeof story.chapters === 'number' ? story.chapters : 0;

function UniverseCard({ story, onOpen, reason }: { story: UniverseStory; onOpen: (id: string) => void; reason?: string }) {
  return <button className="reader-universe-card" onClick={() => onOpen(story.id)}>
    <img src={coverOf(story)} alt={`${story.title} cover`} onError={event => { const image = event.currentTarget; if (image.dataset.fallback !== 'true') { image.dataset.fallback = 'true'; image.src = '/assets/cover.jpg'; } }} />
    <span className="reader-universe-card-copy">
      <strong>{story.title}</strong>
      <small>{story.genre} · by {story.author}</small>
      <small>{chapterCount(story)} chapter{chapterCount(story) === 1 ? '' : 's'}{story.rating?.count ? ` · ${story.rating.average}/5` : ''}</small>
      {reason && <em>{reason}</em>}
    </span>
  </button>;
}

export function DiscoveryUniverse({ onOpen, onCategory, notify, sessionReady, suppressError = false }: {
  onOpen: (id: string) => void;
  onCategory: (name: string) => void;
  notify: (message: string, type?: string) => void;
  sessionReady: boolean;
  suppressError?: boolean;
}) {
  const [data, setData] = useState<Discovery | null>(null);
  const [following, setFollowing] = useState<FollowingFeed | null>(null);
  const [error, setError] = useState('');
  const [openAuthor, setOpenAuthor] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const [discovery, feed] = await Promise.all([
        api<unknown>('/reader/discover').then(value => parseReaderDiscovery<UniverseStory>(value)),
        sessionReady ? api<unknown>('/reader/following').then(value => parseReaderFollowing<UniverseStory>(value)).catch(() => null) : Promise.resolve(null),
      ]);
      if (id !== requestId.current) return;
      setData(discovery as Discovery);
      setFollowing(feed as FollowingFeed | null);
      setError('');
    } catch (e: any) {
      if (id !== requestId.current) return;
      setError(e.message || 'Discovery is temporarily unavailable.');
    }
  }, [sessionReady]);
  useEffect(() => { void load(); return () => { requestId.current += 1; }; }, [load]);

  if (error) return suppressError ? null : <div className="reader-error" role="alert"><p>{error}</p><Button onClick={() => void load()}>Try again</Button></div>;
  if (!data) return <p className="muted" role="status"><LoaderCircle size={16} className="spin" /> Loading the reader universe…</p>;

  return <div className="reader-universe">
    <section className="reader-universe-section" aria-labelledby="reader-trending-title">
      <div className="reader-section-heading">
        <div><p className="eyebrow">DISCOVERY</p><h2 id="reader-trending-title"><Flame size={18} /> Trending now</h2><p className="muted small">An honest engagement score from public chapters, likes, ratings, reviews and saved reading progress.</p></div>
        <Badge tone="purple">{data.total} public {data.total === 1 ? 'story' : 'stories'}</Badge>
      </div>
      <div className="reader-universe-grid">{data.trending.slice(0, 8).map(story => <UniverseCard key={story.id} story={story} onOpen={onOpen} />)}</div>
    </section>

    <section className="reader-universe-section" aria-labelledby="reader-categories-title">
      <div className="reader-section-heading"><div><p className="eyebrow">BROWSE</p><h2 id="reader-categories-title">Categories &amp; genres</h2><p className="muted small">Choose a category to narrow the public catalogue.</p></div></div>
      <div className="reader-chips" role="group" aria-label="Browse categories">{data.categories.slice(0, 18).map(category => <button key={category.name} className="reader-chip" onClick={() => onCategory(category.name)}>{category.name}<span>{category.count}</span></button>)}</div>
    </section>

    <section className="reader-universe-section" aria-labelledby="reader-recommendations-title">
      <div className="reader-section-heading"><div><p className="eyebrow">FOR YOU</p><h2 id="reader-recommendations-title">Recommended for you</h2><p className="muted small">Built from your public reading history, ratings and followed authors. Sign in to personalise it.</p></div></div>
      <div className="reader-universe-grid">{data.recommendations.slice(0, 8).map(story => <UniverseCard key={story.id} story={story} onOpen={onOpen} reason={story.reason} />)}</div>
    </section>

    <section className="reader-universe-section" aria-labelledby="reader-authors-title">
      <div className="reader-section-heading"><div><p className="eyebrow">PEOPLE</p><h2 id="reader-authors-title"><Users size={18} /> Popular authors</h2><p className="muted small">Writers with the most public reading activity and followers.</p></div></div>
      <div className="reader-authors-grid">{data.popularAuthors.slice(0, 6).map(author => <article className="card reader-author-card" key={author.id || author.name}>
        <div className="reader-author-card-head"><span className="profile-avatar">{author.name.slice(0, 1).toUpperCase()}</span><div><h3>{author.name}</h3><small>{author.followers} follower{author.followers === 1 ? '' : 's'} · {author.stories} public {author.stories === 1 ? 'story' : 'stories'}</small></div></div>
        {author.bio && <p className="muted small">{author.bio}</p>}
        <div className="account-actions"><Button onClick={() => setOpenAuthor(openAuthor === (author.id || author.name) ? null : (author.id || author.name))}>{openAuthor === (author.id || author.name) ? 'Hide stories' : 'View stories'}</Button></div>
        {openAuthor === (author.id || author.name) && <div className="reader-author-card-stories">{author.novels.map(novel => <button key={novel.id} onClick={() => onOpen(novel.id)}>{novel.title}<span>{novel.genre}</span></button>)}</div>}
      </article>)}</div>
    </section>

    {following && following.feed.length > 0 && <section className="reader-universe-section" aria-labelledby="reader-following-title">
      <div className="reader-section-heading"><div><p className="eyebrow">YOUR FEED</p><h2 id="reader-following-title">From authors you follow</h2><p className="muted small">New chapters from writers you follow appear here. Nothing unpublished is included.</p></div><Badge tone="teal">{following.following} following</Badge></div>
      <div className="reader-universe-grid">{following.feed.slice(0, 8).map(story => <UniverseCard key={story.id} story={story} onOpen={onOpen} reason={story.latestChapter ? `Latest: ${story.latestChapter.title}` : undefined} />)}</div>
    </section>}

    <section className="reader-universe-section" aria-labelledby="reader-recent-title">
      <div className="reader-section-heading"><div><p className="eyebrow">FRESH PAGES</p><h2 id="reader-recent-title"><Clock3 size={18} /> Recently published</h2><p className="muted small">The newest public chapters across the catalogue.</p></div></div>
      <div className="reader-universe-grid">{data.recent.slice(0, 8).map(story => <UniverseCard key={story.id} story={story} onOpen={onOpen} />)}</div>
    </section>
  </div>;
}

export function StoryTools({ story, token, sessionReady, sessionChecked = true, notify }: {
  story: StoryRef;
  token?: string | null;
  sessionReady: boolean;
  sessionChecked?: boolean;
  notify: (message: string, type?: string) => void;
}) {
  const [rating, setRating] = useState<RatingSummary | null>(null);
  const [reviews, setReviews] = useState<CommunityItem[]>([]);
  const [lists, setLists] = useState<ReadingList[]>([]);
  const [selectedList, setSelectedList] = useState('');
  const [newList, setNewList] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    const [summary, community, readingLists] = await Promise.all([
      api<RatingSummary>(`/reader/${story.id}/rating-summary${query}`).catch(() => null),
      api<CommunityItem[]>(`/reader/${story.id}/community${query}`).catch(() => []),
      sessionReady ? api<{ lists: ReadingList[] }>('/reading-lists').catch(() => ({ lists: [] })) : Promise.resolve({ lists: [] }),
    ]);
    setRating(summary);
    setReviews((community || []).filter(item => item.type === 'review'));
    setLists(readingLists.lists || []);
  }, [story.id, token, sessionReady]);
  useEffect(() => { void load(); }, [load]);

  const rate = async (value: number) => {
    if (!sessionChecked) { notify('Still checking your account — try again in a moment.', 'info'); return; }
    if (!sessionReady) { notify('Sign in to rate this story.', 'info'); return; }
    setBusy('rating');
    try {
      await api(`/reader/${story.id}/community`, { method: 'POST', body: JSON.stringify({ type: 'rating', rating: value, token }) });
      notify(`Rated ${value} out of 5.`);
      await load();
    } catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };

  const share = async () => {
    setBusy('share');
    try {
      const value = await api<{ url: string; title: string; text: string }>(`/reader/${story.id}/share`, { method: 'POST', body: JSON.stringify({ channel: 'copy', token }) });
      setShareUrl(value.url);
      if (navigator.share) {
        try { await navigator.share({ title: value.title, text: value.text, url: value.url }); notify('Share sheet opened.'); }
        catch (error: any) { if (error?.name !== 'AbortError') throw error; }
      } else {
        await navigator.clipboard.writeText(value.url);
        notify('Share link copied.');
      }
    } catch (e: any) { notify(e.message || 'Could not create a share link.', 'error'); }
    setBusy('');
  };

  const addToList = async () => {
    if (!selectedList) { notify('Choose a reading list first.', 'info'); return; }
    setBusy('list');
    try {
      await api(`/reading-lists/${selectedList}/stories`, { method: 'POST', body: JSON.stringify({ novelId: story.id }) });
      notify('Added to your reading list.');
      await load();
    } catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };

  const createList = async () => {
    if (!newList.trim()) return;
    setBusy('create');
    try {
      const value = await api<{ list: ReadingList }>('/reading-lists', { method: 'POST', body: JSON.stringify({ name: newList.trim() }) });
      setNewList(''); setSelectedList(value.list.id);
      notify('Reading list created.');
      await load();
    } catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };

  return <section className="card reader-story-tools" aria-labelledby="reader-ratings-title">
    <div className="reader-section-heading"><div><p className="eyebrow">COMMUNITY</p><h2 id="reader-ratings-title"><Star size={18} /> Reader ratings &amp; lists</h2></div><Button icon={Share2} onClick={() => void share()} disabled={busy === 'share'}>{busy === 'share' ? 'Preparing link…' : 'Share story'}</Button></div>
    <div className="reader-rating-summary">
      <strong>{rating?.average ? `${rating.average} out of 5` : 'No ratings yet'}</strong>
      <span className="muted small">{rating?.count || 0} rating{(rating?.count || 0) === 1 ? '' : 's'}{rating?.mine ? ` · you rated ${rating.mine}/5` : ''}</span>
      <div className="account-actions" role="group" aria-label="Rate this story">{[1, 2, 3, 4, 5].map(value => <Button key={value} onClick={() => void rate(value)} disabled={busy === 'rating' || !sessionChecked}>{rating?.mine === value ? `${value}★ selected` : `${value}★`}</Button>)}</div>
    </div>
    {reviews.length > 0 && <div className="reader-review-list"><h3>Reader reviews</h3>{reviews.slice(0, 5).map(review => <article key={review.id}><strong>{review.author}</strong>{review.rating ? <span className="muted small"> · {review.rating}/5</span> : null}<p>{review.text}</p></article>)}</div>}
    {!sessionChecked ? <p className="muted small">Checking your account…</p> : sessionReady ? <div className="reader-list-tools">
      <Field label="Add to reading list"><select value={selectedList} onChange={e => setSelectedList(e.target.value)}><option value="">Choose a list</option>{lists.map(list => <option key={list.id} value={list.id}>{list.name} ({list.count})</option>)}</select></Field>
      <Button icon={ListPlus} onClick={() => void addToList()} disabled={busy === 'list' || !selectedList}>Add to list</Button>
      <Field label="New reading list"><input value={newList} onChange={e => setNewList(e.target.value)} placeholder="e.g. Rainy evening reads" /></Field>
      <Button onClick={() => void createList()} disabled={busy === 'create' || !newList.trim()}>Create list</Button>
    </div> : <p className="muted small">Sign in to rate, review and organise stories into reading lists.</p>}
    {shareUrl && <p className="muted small" role="status">Share link: <span className="reader-share-url">{shareUrl}</span></p>}
  </section>;
}

export function ReadingTools({ story, chapter, chapters, index, focusMode, onToggleFocus }: {
  story: StoryRef;
  chapter: { id: string; number: number; title: string };
  chapters: { id: string; number: number; title: string }[];
  index: number;
  focusMode: boolean;
  onToggleFocus: () => void;
}) {
  const total = chapters.length || 1;
  const percent = Math.max(0, Math.min(100, Math.round((index + 1) / total * 100)));
  return <div className="reader-reading-tools">
    <div className="reader-progress" role="progressbar" aria-label={`Reading progress in ${story.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
    <span className="muted small">Chapter {index + 1} of {total} · {percent}% through the published story</span>
    <Button icon={focusMode ? Minimize2 : Maximize2} onClick={onToggleFocus}>{focusMode ? 'Exit focus mode' : 'Focus mode'}</Button>
    {focusMode && <span className="muted small">Distraction-free reading. Press Escape to exit.</span>}
  </div>;
}

export function LibraryUniverse({ onOpen, notify, sessionReady }: {
  onOpen: (novelId: string, chapterId?: string) => void;
  notify: (message: string, type?: string) => void;
  sessionReady: boolean;
}) {
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [lists, setLists] = useState<ReadingList[]>([]);
  const [following, setFollowing] = useState<FollowingFeed | null>(null);
  const [newList, setNewList] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    if (!sessionReady) return;
    try {
      const [historyValue, listValue, followValue] = await Promise.all([
        api<{ items: HistoryItem[] }>('/reader/history').catch(() => ({ items: [] })),
        api<{ lists: ReadingList[] }>('/reading-lists').catch(() => ({ lists: [] })),
        api<FollowingFeed>('/reader/following').catch(() => null),
      ]);
      setHistory(historyValue.items || []);
      setLists(listValue.lists || []);
      setFollowing(followValue);
      setError('');
    } catch (e: any) { setError(e.message || 'Your library is temporarily unavailable.'); }
  }, [sessionReady]);
  useEffect(() => { void load(); }, [load]);

  const createList = async () => {
    if (!newList.trim()) return;
    setBusy('create');
    try { await api('/reading-lists', { method: 'POST', body: JSON.stringify({ name: newList.trim() }) }); setNewList(''); notify('Reading list created.'); await load(); }
    catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };
  const removeStory = async (listId: string, novelId: string) => {
    try { await api(`/reading-lists/${listId}/stories/${novelId}`, { method: 'DELETE' }); await load(); }
    catch (e: any) { notify(e.message, 'error'); }
  };
  const removeList = async (listId: string) => {
    try { await api(`/reading-lists/${listId}`, { method: 'DELETE' }); notify('Reading list deleted.'); await load(); }
    catch (e: any) { notify(e.message, 'error'); }
  };

  if (!sessionReady) return <section className="card reader-library"><h2><History size={18} /> Reading history</h2><p className="muted">Sign in to keep a private reading history and build reading lists.</p></section>;
  return <div className="reader-library-universe">
    {error && <p className="info-banner" role="alert">{error}</p>}
    <section className="card reader-library" aria-labelledby="reader-history-title">
      <h2 id="reader-history-title"><History size={18} /> Reading history</h2>
      <p className="muted small">Private to you. Only chapters that remain public are listed.</p>
      {history.length ? <div className="reader-history-list">{history.slice(0, 20).map(item => <div className="reader-history-row" key={item.id}><span><strong>{item.story.title}</strong><small>Chapter {item.chapter.number}: {item.chapter.title}{item.progress !== null ? ` · ${item.progress}%` : ''}{item.readAt ? ` · ${new Date(item.readAt).toLocaleDateString()}` : ''}</small></span><Button onClick={() => onOpen(item.novelId, item.chapterId)}>Resume</Button></div>)}</div> : <p className="muted small">Open a published chapter and it will appear here.</p>}
    </section>
    <section className="card reader-library" aria-labelledby="reader-lists-title">
      <div className="reader-section-heading"><div><h2 id="reader-lists-title"><ListPlus size={18} /> Reading lists</h2><p className="muted small">Organise public stories into your own shelves.</p></div></div>
      <div className="reader-list-create"><Field label="New reading list"><input value={newList} onChange={e => setNewList(e.target.value)} placeholder="e.g. Stories for the train" /></Field><Button onClick={() => void createList()} disabled={busy === 'create' || !newList.trim()}>Create reading list</Button></div>
      {lists.length ? <div className="reader-lists-grid">{lists.map(list => <article className="reader-list-card" key={list.id}><div className="reader-section-heading"><div><h3>{list.name}</h3><small className="muted">{list.count} {list.count === 1 ? 'story' : 'stories'}</small></div><Button icon={Trash2} onClick={() => void removeList(list.id)}>Delete</Button></div>{list.stories.length ? list.stories.map(story => <div className="reader-list-row" key={story.id}><button onClick={() => onOpen(story.id)}>{story.title}<small>{story.genre}</small></button><Button onClick={() => void removeStory(list.id, story.id)}>Remove</Button></div>) : <p className="muted small">No stories yet. Add one from a story page.</p>}</article>)}</div> : <p className="muted small">No reading lists yet.</p>}
    </section>
    {following && following.feed.length > 0 && <section className="card reader-library" aria-labelledby="reader-following-list-title">
      <h2 id="reader-following-list-title"><UserPlus size={18} /> Authors you follow</h2>
      <div className="reader-lists-grid">{following.authors.map(author => <article className="reader-list-card" key={author.id}><h3>{author.name}</h3><small className="muted">{author.followers} follower{author.followers === 1 ? '' : 's'}</small>{author.novels.map(novel => <div className="reader-list-row" key={novel.id}><button onClick={() => onOpen(novel.id)}>{novel.title}<small>{novel.genre}</small></button></div>)}</article>)}</div>
    </section>}
  </div>;
}
