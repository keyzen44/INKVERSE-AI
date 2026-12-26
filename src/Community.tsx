import { useCallback, useEffect, useState } from 'react';
import { BarChart3, BookOpen, Heart, Library, Plus, Star, Trash2, UserPlus } from 'lucide-react';
import { api } from './api';
import { Badge, Button, Field, PageHeading } from './ui';

interface CatalogBook {
  id: string; title: string; genre: string; genres?: string[]; description: string; shortDescription?: string;
  cover: string; author: string; authorId?: string | null; chapters: number; likes: number; featured?: boolean;
  publishedAt?: string; wordCount?: number;
}
interface RatingSummary { average: number | null; count: number; distribution: Record<string, number>; mine: number | null; }
interface CommunityItem { id: string; author: string; type: string; text?: string; rating?: number; created?: string; }
interface Collection { id: string; name: string; novelIds: string[]; stories: CatalogBook[]; createdAt: string; }
interface FeedEntry extends CatalogBook { latestChapter: { id: string; number: number; title: string; updated: string } | null; recentReviews: CommunityItem[]; }
interface DashboardNovel { id: string; title: string; visibility: string; publicChapters: number; likes: number; followers: number; ratings: { average: number | null; count: number }; reviews: number; readers: number; chaptersPerformance: { id: string; number: number; title: string; readersReached: number }[]; }
interface CreatorDashboard { totals: { stories: number; publishedStories: number; followers: number; ratingsReceived: number; reviewsReceived: number; readersTotal: number }; novels: DashboardNovel[]; note: string; }

const stars = (value: number | null) => '★★★★★'.slice(0, Math.round(value || 0)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(value || 0));

export default function CommunityPage() {
  const [books, setBooks] = useState<CatalogBook[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<CatalogBook | null>(null);
  const [rating, setRating] = useState<RatingSummary | null>(null);
  const [reviews, setReviews] = useState<CommunityItem[]>([]);
  const [myRating, setMyRating] = useState(0);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [newCollection, setNewCollection] = useState('');
  const [addTo, setAddTo] = useState('');
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [suggestions, setSuggestions] = useState<CatalogBook[]>([]);
  const [following, setFollowing] = useState(0);
  const [dashboard, setDashboard] = useState<CreatorDashboard | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const loadCatalog = useCallback(async () => {
    const result: any = await api(`/reader?q=${encodeURIComponent(query)}&page=1&limit=24`).catch(() => ({ items: [] }));
    setBooks(result.items || []);
  }, [query]);

  const loadCollections = useCallback(async () => {
    const result: any = await api('/collections').catch(() => null);
    if (result) setCollections(result.collections || []);
  }, []);

  const loadDashboard = useCallback(async () => {
    const result: any = await api('/community/creator-dashboard').catch(() => null);
    if (result?.totals) setDashboard(result);
  }, []);

  const loadFeed = useCallback(async () => {
    const result: any = await api('/community/feed').catch(() => null);
    if (result) { setFeed(result.feed || []); setSuggestions(result.suggestions || []); setFollowing(result.following || 0); }
  }, []);

  const loadDetail = useCallback(async (book: CatalogBook) => {
    setSelected(book);
    const [summaryRes, communityRes] = await Promise.all([
      api<any>(`/reader/${book.id}/rating-summary`).catch(() => null),
      api<any>(`/reader/${book.id}/community`).catch(() => null),
    ]);
    if (summaryRes) { setRating(summaryRes); setMyRating(summaryRes.mine || 0); }
    if (communityRes) setReviews((communityRes.comments || communityRes.items || communityRes || []).filter?.((c: CommunityItem) => ['review', 'comment'].includes(c.type)) || []);
  }, []);

  useEffect(() => { void loadCatalog(); }, [loadCatalog]);
  useEffect(() => { void loadCollections(); void loadFeed(); void loadDashboard(); }, [loadCollections, loadFeed, loadDashboard]);

  const act = async (fn: () => Promise<void>, ok?: string) => {
    setBusy('…'); setNotice('');
    try { await fn(); if (ok) setNotice(ok); } catch (error: any) { setNotice(error?.message || 'Something went wrong.'); }
    setBusy('');
  };

  const communityAction = (type: string, extra: Record<string, any> = {}) => act(async () => {
    if (!selected) return;
    await api(`/reader/${selected.id}/community`, { method: 'POST', body: JSON.stringify({ type, ...extra }) });
    await loadDetail(selected);
    await loadCatalog();
    await loadFeed();
  }, type === 'follow' ? 'Follow updated.' : type === 'rating' ? 'Rating saved.' : 'Updated.');

  const createCollection = () => act(async () => {
    if (!newCollection.trim()) return;
    await api('/collections', { method: 'POST', body: JSON.stringify({ name: newCollection.trim() }) });
    setNewCollection('');
    await loadCollections();
  }, 'Collection created.');

  const addToCollection = () => act(async () => {
    if (!selected || !addTo) return;
    await api(`/collections/${addTo}/items`, { method: 'POST', body: JSON.stringify({ novelId: selected.id }) });
    await loadCollections();
  }, 'Added to collection.');

  const removeFromCollection = (collection: Collection, novelId: string) => act(async () => {
    await api(`/collections/${collection.id}/items/${novelId}`, { method: 'DELETE' });
    await loadCollections();
  });

  const deleteCollection = (collection: Collection) => act(async () => {
    if (!confirm(`Delete collection “${collection.name}”? The stories themselves are untouched.`)) return;
    await api(`/collections/${collection.id}`, { method: 'DELETE' });
    await loadCollections();
  });

  return (
    <>
      <PageHeading eyebrow="PHASE 3 · COMMUNITY" title="Community & collections" description="Discover published stories, rate and review them, follow authors, and curate your own collections. Money doesn't enter the picture here — reader support stays disabled until a payment provider and legal/tax review are in place (see Account settings)." />
      {notice && <p className="notice-line" role="status">{notice}</p>}
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Search the catalog"><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Titles, authors, genres…" /></Field>
          </div>
          <div className="community-grid">
            {books.map(book => (
              <button key={book.id} type="button" className={`community-card ${selected?.id === book.id ? 'community-card-active' : ''}`} onClick={() => void loadDetail(book)}>
                {book.cover ? <img src={book.cover} alt="" className="community-cover" /> : <span className="community-cover community-cover-fallback"><BookOpen size={22} /></span>}
                <span className="community-card-body">
                  <strong>{book.title}</strong>
                  <span className="muted small">by {book.author} · {book.genre}</span>
                  <span className="muted small">{book.chapters} chapters · <Heart size={11} /> {book.likes}</span>
                  {book.featured && <Badge tone="purple">featured</Badge>}
                </span>
              </button>
            ))}
            {books.length === 0 && <p className="muted">Nothing published matches right now. Publish a story from the workspace and it appears here.</p>}
          </div>

          {selected && (
            <div className="community-detail">
              <h3>{selected.title}</h3>
              <p className="muted small">by {selected.author} · {selected.chapters} published chapter(s){selected.publishedAt ? ` · since ${new Date(selected.publishedAt).toLocaleDateString()}` : ''}</p>
              <p>{selected.shortDescription || selected.description}</p>
              <div className="chip-row">
                <span className="rating-stars" aria-label={rating?.average ? `Average rating ${rating.average} of 5 from ${rating.count} ratings` : 'No ratings yet'}>{stars(rating?.average ?? null)}</span>
                <span className="muted small">{rating ? (rating.average ? `${rating.average} average · ${rating.count} rating(s)` : 'No ratings yet — be the first.') : '…'}</span>
              </div>
              <div className="button-row">
                {[1, 2, 3, 4, 5].map(n => (
                  <Button key={n} icon={Star} onClick={() => void communityAction('rating', { rating: n })} disabled={Boolean(busy)} aria-label={`Rate ${n} of 5`}>
                    {n}{myRating === n ? ' ✓' : ''}
                  </Button>
                ))}
                <Button icon={Heart} onClick={() => void communityAction('like')}>Like</Button>
                <Button icon={UserPlus} onClick={() => void communityAction('follow')}>Follow author</Button>
                <Button icon={BookOpen} onClick={() => { window.location.hash = 'reader'; }}>Open in Reader</Button>
              </div>
              {collections.length > 0 && (
                <div className="inline-form">
                  <Field label="Add to collection"><select value={addTo} onChange={e => setAddTo(e.target.value)}><option value="">Choose…</option>{collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
                  <Button icon={Library} onClick={addToCollection} disabled={!addTo || Boolean(busy)}>Add</Button>
                </div>
              )}
              <h4>Reader reviews & comments</h4>
              {reviews.length === 0 && <p className="muted small">No reviews yet — rating above is the fastest way in. (Full commenting lives on the Reader page.)</p>}
              {reviews.slice(0, 6).map(item => (
                <div key={item.id} className="community-review">
                  <strong>{item.author}</strong> {item.rating ? <span className="rating-stars small">{stars(item.rating)}</span> : null}
                  <span className="muted small"> · {item.type}{item.created ? ` · ${new Date(item.created).toLocaleDateString()}` : ''}</span>
                  {item.text && <p>{item.text}</p>}
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3><BarChart3 size={15} /> Creator dashboard</h3>
            {dashboard ? (
              <>
                <div className="chip-row">
                  <span className="chip">{dashboard.totals.stories} stor{dashboard.totals.stories === 1 ? 'y' : 'ies'}</span>
                  <span className="chip">{dashboard.totals.publishedStories} published</span>
                  <span className="chip">{dashboard.totals.followers} follower{dashboard.totals.followers === 1 ? '' : 's'}</span>
                  <span className="chip">{dashboard.totals.ratingsReceived} rating{dashboard.totals.ratingsReceived === 1 ? '' : 's'} received</span>
                  <span className="chip">{dashboard.totals.reviewsReceived} review{dashboard.totals.reviewsReceived === 1 ? '' : 's'}</span>
                  <span className="chip">{dashboard.totals.readersTotal} reader{dashboard.totals.readersTotal === 1 ? '' : 's'}</span>
                </div>
                {dashboard.novels.length === 0 && <p className="muted small">No stories yet — your audience numbers will collect here once you create and publish work.</p>}
                <div className="stack-list">
                  {dashboard.novels.map(novel => (
                    <div key={novel.id} className="feed-entry">
                      <strong>{novel.title}</strong>
                      <span className="muted small">{novel.visibility} · {novel.publicChapters} public chapter{novel.publicChapters === 1 ? '' : 's'}</span>
                      <span className="muted small"><span className="rating-stars small">{stars(novel.ratings.average)}</span> {novel.ratings.average ?? '—'} ({novel.ratings.count} rating{novel.ratings.count === 1 ? '' : 's'}) · {novel.reviews} review{novel.reviews === 1 ? '' : 's'}</span>
                      <span className="muted small"><Heart size={11} /> {novel.likes} · {novel.followers} follower{novel.followers === 1 ? '' : 's'} · {novel.readers} reader{novel.readers === 1 ? '' : 's'} with progress saved</span>
                      {novel.chaptersPerformance.length > 0 && (() => { const best = [...novel.chaptersPerformance].sort((a, b) => b.readersReached - a.readersReached)[0]; return <span className="muted small">Best-reached chapter: ch {best.number} “{best.title}” — {best.readersReached} reader{best.readersReached === 1 ? '' : 's'} currently there</span>; })()}
                    </div>
                  ))}
                </div>
                <p className="muted small">{dashboard.note}</p>
              </>
            ) : <p className="muted small">Loading your audience numbers…</p>}
          </section>

          <section className="card">
            <h3>Following feed</h3>
            <p className="muted small">You follow {following} author(s). New chapters from them land here.</p>
            {feed.map(entry => (
              <div key={entry.id} className="feed-entry">
                <strong>{entry.title}</strong>
                <span className="muted small">by {entry.author}{entry.latestChapter ? ` · latest: ch ${entry.latestChapter.number} “${entry.latestChapter.title}”` : ''}</span>
                {entry.recentReviews[0] && <span className="muted small">“{entry.recentReviews[0].text}” — {entry.recentReviews[0].author}</span>}
                <Button onClick={() => void loadDetail(entry)}>View</Button>
              </div>
            ))}
            {following === 0 && (
              <>
                <p className="muted small">Follow an author from any story above and their new chapters will collect here. Until then, meet a few published stories:</p>
                {suggestions.map(book => (
                  <div key={book.id} className="feed-entry">
                    <strong>{book.title}</strong><span className="muted small">by {book.author}</span>
                    <Button onClick={() => void loadDetail(book)}>View</Button>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="card">
            <h3>My collections</h3>
            <div className="inline-form">
              <Field label="New collection"><input value={newCollection} onChange={e => setNewCollection(e.target.value)} placeholder="Weekend reads" /></Field>
              <Button icon={Plus} onClick={createCollection} disabled={!newCollection.trim() || Boolean(busy)}>Create</Button>
            </div>
            <div className="stack-list">
              {collections.map(collection => (
                <div key={collection.id} className="collection-card">
                  <div className="room-entry-head">
                    <strong>{collection.name}</strong>
                    <span className="muted small">{collection.stories.length} stor{collection.stories.length === 1 ? 'y' : 'ies'}</span>
                    <Button icon={Trash2} variant="danger" onClick={() => void deleteCollection(collection)}>Delete</Button>
                  </div>
                  {collection.stories.map(storyItem => (
                    <div key={storyItem.id} className="list-row">
                      <span>{storyItem.title} <span className="muted small">· {storyItem.author}</span></span>
                      <Button icon={Trash2} variant="danger" onClick={() => void removeFromCollection(collection, storyItem.id)}>Remove</Button>
                    </div>
                  ))}
                  {collection.stories.length === 0 && <p className="muted small">Empty — select a story on the left and add it.</p>}
                </div>
              ))}
              {collections.length === 0 && <p className="muted small">No collections yet. Create one, then add published stories to it.</p>}
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
