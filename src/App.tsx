import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BookOpenText, BookOpen, ChevronDown, ChevronRight, CircleHelp, Feather, GitBranch, Image, LayoutDashboard, Menu, MessageCircle, Network, Plus, Search, Settings2, Sparkles, Users, X, Clock3, Check, ArrowUpRight, BookHeart, Globe2, UserRound, Sun, Moon, Brain, Milestone, ShieldAlert, Mountain, PersonStanding, KeyRound, ShieldCheck, Waypoints, Boxes, Clapperboard, Watch, Film, MessagesSquare, UsersRound} from 'lucide-react';
import { api, getApiToken, setApiToken, storyApi } from './api';
import { AppContext } from './context';
import type { Entity, Chapter, NovelSummary, Story, View } from './types';
import { Badge, Button, IconButton } from './ui';
import Landing from './Landing';
import type { User } from './Account';
import { navigation as registryNavigation, navigationGroups } from './modules/registry';
import { savePreferences, syncPreferences } from './modules/profile';
import { track } from './modules/home';
import { bootstrapDemo } from './demo';

// Begin the health probe before React mounts so the demo snapshot is restored
// before the workspace bootstrap reads /api/novels.
const demoBootstrap = bootstrapDemo();

const Dashboard = lazy(() => import('./Dashboard'));
const Overview = lazy(() => import('./Overview'));
const GraphPage = lazy(() => import('./Graph'));
const CharactersPage = lazy(() => import('./Characters'));
const SecretsPage = lazy(() => import('./Secrets'));
const TimelinePage = lazy(() => import('./Timeline'));
const BranchesPage = lazy(() => import('./Branches'));
const WritingPage = lazy(() => import('./Writing'));
const AiStudioPage = lazy(() => import('./AiStudio'));
const CharacterLabPage = lazy(() => import('./CharacterLab'));
const AssetsPage = lazy(() => import('./Extras').then(module => ({ default: module.AssetsPage })));
const WorldPage = lazy(() => import('./Extras').then(module => ({ default: module.WorldPage })));
const Modals = lazy(() => import('./Modals'));
const AccountPage = lazy(() => import('./Account'));
const JournalPage = lazy(() => import('./Journal'));
const ReaderPage = lazy(() => import('./Reader'));
const ConsistencyPage = lazy(() => import('./Consistency'));
const PlotBoardPage = lazy(() => import('./PlotBoard'));
const MemoryPage = lazy(() => import('./Memory'));
const IntelligencePage = lazy(() => import('./Intelligence'));
const WorldBuilderPage = lazy(() => import('./WorldBuilder'));
const CharacterStudioPage = lazy(() => import('./CharacterStudio'));
const RelationshipNetPage = lazy(() => import('./RelationshipNet'));
const SceneComposerPage = lazy(() => import('./SceneComposer'));
const AssetLibraryPage = lazy(() => import('./AssetLibrary'));
const Timeline3DPage = lazy(() => import('./Timeline3D'));
const ConsistencyLockPage = lazy(() => import('./ConsistencyLock'));
const AnimaticPage = lazy(() => import('./Animatic'));
const RoomsPage = lazy(() => import('./Rooms'));
const CommunityPage = lazy(() => import('./Community'));
const ImageStudioPage = lazy(() => import('./ImageStudio'));
const MangaStudioPage = lazy(() => import('./MangaStudio'));

function RouteLoading() { return <div className="route-loading" role="status"><span><Sparkles size={23}/></span><strong>Opening your workspace…</strong><small>Your story is right where you left it.</small></div>; }

const navigation = registryNavigation;
const viewFromHash = (): View => { const value = window.location.hash.replace('#','').split('?')[0]; if (value === 'reset' || value === 'verify') return 'account'; if (value === 'landing' || !value) return 'landing'; return navigation.some(n => n.id === value) ? value as View : 'overview'; };

export default function App() {
  const [story,setStory] = useState<Story | null>(null);
  const storyRef = useRef<Story | null>(null); storyRef.current = story;
  const [novels,setNovels] = useState<NovelSummary[]>([]);
  const [view,setView] = useState<View>(viewFromHash);
  const [modal,setModal] = useState<{type:string;payload?:any} | null>(null);
  const [projectMenu,setProjectMenu] = useState(false);
  const [branchMenu,setBranchMenu] = useState(false);
  const [mobileNav,setMobileNav] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const [toastMessage,setToastMessage] = useState<{message:string;type:string} | null>(null);
  const [error,setError] = useState('');
  const [authRequired,setAuthRequired] = useState(false);
  const [token,setToken] = useState(getApiToken);
  const [provider,setProvider] = useState('local');
  const [user,setUser] = useState<User | null>(null);
  const [accountsEnabled,setAccountsEnabled] = useState(false);
  const loadSequence = useRef(0);
  const [emptyTitle,setEmptyTitle] = useState('');
  const [noStories,setNoStories] = useState(false);
  const [theme,setTheme] = useState(() => localStorage.getItem('inkverse.theme') || 'dark');
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('inkverse.theme', theme); }, [theme]);
  const chooseTheme = (next:string) => { setTheme(next); localStorage.setItem('inkverse.theme', next); if (user) savePreferences({ theme: next as 'dark' | 'light' }).catch(() => {}); };
  const toast = useCallback((message:string,type='success') => { setToastMessage({message,type}); },[]);
  useEffect(() => { if (!toastMessage) return; const timer = setTimeout(() => setToastMessage(null),4000); return () => clearTimeout(timer); },[toastMessage]);
  const load = async () => {
    // Several loads can overlap during sign-in: the account screen refreshes
    // immediately, then the hash change triggers the workspace bootstrap.
    // Only the newest request may update auth state or workspace data.
    const sequence = ++loadSequence.current;
    const isCurrent = () => sequence === loadSequence.current;
    await demoBootstrap;
    if (!isCurrent()) return;
    try {
      setError('');
      const [account, status] = await Promise.all([api('/account'), api('/account/status')]);
      if (!isCurrent()) return;
      setUser(account.user || null);
      setAccountsEnabled(Boolean(status.enabled));
      if (account.user) {
        const saved = await api('/preferences').catch(() => null);
        if (!isCurrent()) return;
        if (saved?.preferences) {
          syncPreferences(saved.preferences);
          if (saved.preferences.theme && saved.preferences.theme !== theme) {
            setTheme(saved.preferences.theme);
            localStorage.setItem('inkverse.theme', saved.preferences.theme);
          }
        }
      }
      const health = await api('/health');
      if (!isCurrent()) return;
      setProvider(health.provider);
      const currentView = viewFromHash();
      if (currentView === 'landing' || currentView === 'reader' || currentView === 'account' || currentView === 'journal' || currentView === 'dashboard') {
        if (currentView !== 'journal' || (status.enabled && !account.user)) {
          if (!account.user && status.enabled) setStory(null);
          return;
        }
      }
      const list = await api<NovelSummary[]>('/novels');
      if (!isCurrent()) return;
      setNovels(list);
      const remembered = localStorage.getItem('inkverse.novel');
      const id = list.find(n => n.id === remembered)?.id || list[0]?.id;
      if (id) {
        const current = await api<Story>(`/novels/${encodeURIComponent(id)}`);
        if (!isCurrent()) return;
        setStory(current);
        setNoStories(false);
      } else {
        setStory(null);
        setNoStories(true);
      }
      setAuthRequired(false);
    } catch (e: any) {
      if (!isCurrent()) return;
      setError(e.message);
      if (e.status === 401) setAuthRequired(true);
    }
  };
  useEffect(() => { load(); },[view]);
  useEffect(() => {
    if (!mobileNav) return;
    const prior = document.activeElement as HTMLElement | null;
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const sidebar = sidebarRef.current; const shell = document.querySelector<HTMLElement>('.main-shell'); const shellInert = shell?.inert || false; const shellHidden = shell?.getAttribute('aria-hidden') ?? null; if (shell) { shell.inert = true; shell.setAttribute('aria-hidden', 'true'); } const items = () => [...(sidebar?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') || [])].filter(item => item.getClientRects().length > 0);
    (sidebar?.querySelector<HTMLElement>('.mobile-nav-close') || items()[0])?.focus();
    const trap = (event: KeyboardEvent) => { if (event.key !== 'Tab') return; const controls = items(); const first = controls[0], last = controls.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } };
    document.addEventListener('keydown', trap);
    return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', trap); if (shell) { shell.inert = shellInert; if (shellHidden === null) shell.removeAttribute('aria-hidden'); else shell.setAttribute('aria-hidden', shellHidden); } if (prior?.isConnected) prior.focus(); };
  }, [mobileNav]);
  useEffect(() => { const hash = () => setView(viewFromHash()); window.addEventListener('hashchange',hash); const key = (e:KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setModal({type:'search'}); } if (e.key === '?' && !(e.target instanceof HTMLElement && (e.target.matches('input, textarea, select') || e.target.isContentEditable))) { e.preventDefault(); setModal({type:'help'}); } if (e.key === 'Escape') { setProjectMenu(false); setBranchMenu(false); setMobileNav(false); } }; window.addEventListener('keydown',key); return () => { window.removeEventListener('hashchange',hash); window.removeEventListener('keydown',key); }; },[]);
  const navigate = (next:View) => { setView(next); window.location.hash = next; setMobileNav(false); window.scrollTo({top:0,behavior:'instant'}); };
  const refresh = async (branchId?:string) => { if (!story) return; const current = await storyApi(story.id,branchId || story.branchId).get(); if (storyRef.current?.id === story.id && storyRef.current?.branchId === story.branchId) setStory(current); };
  const mutate = async (path:string,method='POST',body:Record<string,any>={}) => { if (!story) throw new Error('Story is still loading.'); const result = await storyApi(story.id,story.branchId).mutate(path,method,body); const stillCurrent = storyRef.current?.id === story.id && storyRef.current?.branchId === story.branchId; if (stillCurrent && result.data && path.endsWith('/merge') && result.branchId !== story.branchId) await refresh(story.branchId); else if (stillCurrent && result.data) setStory(result); else if (stillCurrent) await refresh(); const list = await api<NovelSummary[]>('/novels'); setNovels(list); return result; };
  const selectBranch = async (id:string) => { if (!story) return; const result = await api<Story>(`/novels/${story.id}/branches/${id}/select`,{method:'POST',body:JSON.stringify({})}); setStory(result); setBranchMenu(false); };
  const selectNovel = async (id:string) => { const result = await api<Story>(`/novels/${encodeURIComponent(id)}`); setStory(result); localStorage.setItem('inkverse.novel',id); setProjectMenu(false); track({ kind:'story', novelId:id, label: result.title }); navigate('overview'); };
  const openStoryChapter = async (novelId:string, chapterId:string|null) => { try { const result = story?.id === novelId ? story : await api<Story>(`/novels/${encodeURIComponent(novelId)}`); if (story?.id !== novelId) { setStory(result); localStorage.setItem('inkverse.novel', novelId); } const chapter = chapterId ? result.data.chapters.find(item => item.id === chapterId) : result.data.chapters.at(-1); if (chapter) sessionStorage.setItem('inkverse.chapter', chapter.id); track({ kind:'chapter', novelId, chapterId: chapter?.id || chapterId || null, label: chapter?.title || '' }); navigate('writing'); } catch (problem:any) { toast(problem.message, 'error'); } };
  const readStory = (novelId:string, chapterId?:string|null) => { const params = new URLSearchParams({ story: novelId, ...(chapterId ? { chapter: chapterId } : {}) }); window.location.hash = `reader?${params.toString()}`; setView('reader'); };
  const createNovel = async (title:string,genre:string,description?:string) => { const result = await api<Story>('/novels',{method:'POST',body:JSON.stringify({title,genre,description})}); setStory(result); localStorage.setItem('inkverse.novel',result.id); setNovels(await api('/novels')); navigate('overview'); };
  const openModal = (type:string,payload?:any) => { setModal({type,payload}); setProjectMenu(false); setBranchMenu(false); };
  const openEntity = (entity:Entity|string) => { const found = typeof entity === 'string' ? story?.data.entities.find(e => e.id === entity) : entity; if (found) openModal('entity',found); };
  const [chapterRequest, setChapterRequest] = useState<{ id: string; nonce: number } | null>(null);
  const chapterRequestNonce = useRef(0);
  const openChapter = (chapter?:Chapter) => { if (chapter) { sessionStorage.setItem('inkverse.chapter',chapter.id); setChapterRequest({ id: chapter.id, nonce: ++chapterRequestNonce.current }); } if (story) track({ kind:'chapter', novelId: story.id, chapterId: chapter?.id || null, label: chapter?.title || '' }); navigate('writing'); };
  if (view === 'landing') return <Landing onWorkspace={() => navigate(accountsEnabled && !user ? 'account' : 'overview')} onReader={() => navigate('reader')} onAccount={() => navigate('account')}/>;
  if (view === 'account' || view === 'reader' || (view === 'journal' && !story)) return <div className="public-shell"><header><button className="brand" onClick={() => navigate('landing')}><img className="brand-lockup" src="/assets/brand-logo.png" alt="Inkverse AI"/></button><nav><button onClick={() => navigate('overview')}>Workspace</button><button onClick={() => navigate('reader')}>Discover stories</button><button onClick={() => navigate('account')}>{user ? user.name : 'Sign in'}</button></nav></header><main id="workspace-main"><Suspense fallback={<RouteLoading/>}>{view === 'account' ? <AccountPage user={user} refresh={load} notify={toast}/> : view === 'reader' ? <ReaderPage notify={toast}/> : <JournalPage notify={toast}/>}</Suspense></main>{toastMessage && <div className={`toast ${toastMessage.type}`} role="status">{toastMessage.message}</div>}</div>;
  if (view === 'dashboard') return <div className="public-shell dashboard-shell"><header className="dashboard-topbar"><button className="brand" onClick={() => navigate('landing')} aria-label="Inkverse AI home"><img className="brand-lockup" src="/assets/brand-logo.png" alt="Inkverse AI"/></button><nav aria-label="Dashboard navigation"><button onClick={() => navigate('overview')} className="dashboard-workspace-link">Workspace</button><button onClick={() => navigate('reader')}>Discover stories</button><button onClick={() => navigate('journal')}>Personal journal</button><button onClick={() => navigate('community')}>Community</button></nav><div className="dashboard-topbar-actions"><button className="notification-button" title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button>{user ? <button className="dashboard-user" onClick={() => navigate('account')} title="Account settings"><span aria-hidden="true">{user.name.slice(0,1).toUpperCase()}</span>{user.name}</button> : <Button onClick={() => navigate('account')}>Sign in</Button>}</div></header><main id="workspace-main" tabIndex={-1}><Suspense fallback={<RouteLoading/>}><Dashboard user={user} accountMode={accountsEnabled} onNavigate={(next:View) => navigate(next)} onOpenStory={(id:string) => selectNovel(id).catch((problem:any) => toast(problem.message, 'error'))} onOpenChapter={openStoryChapter} onReadStory={readStory} onStoryCreated={(id:string) => selectNovel(id).catch((problem:any) => toast(problem.message, 'error'))} onSignIn={() => navigate('account')} notify={toast}/></Suspense></main>{toastMessage && <div className={`toast ${toastMessage.type}`} role={toastMessage.type === 'error' ? 'alert' : 'status'}><span>{toastMessage.type === 'error' ? <X size={17}/> : toastMessage.type === 'info' ? <Sparkles size={17}/> : <Check size={17}/>}</span>{toastMessage.message}<button aria-label="Dismiss notification" onClick={() => setToastMessage(null)}><X size={15}/></button></div>}</div>;
  if (!story) return <div className="loading-screen"><img src="/assets/brand-emblem.png" alt="Inkverse AI"/><h1>Inkverse <span>AI</span></h1><p>{error || (noStories ? 'Create your first story to begin.' : 'Connecting your imagination…')}</p>{authRequired ? <><form className="auth-form" onSubmit={e => { e.preventDefault(); setApiToken(token); load(); }}><label htmlFor="workspace-token">Workspace access token</label><input id="workspace-token" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)}/><Button variant="primary" type="submit">Unlock workspace</Button></form><Button onClick={() => navigate('account')}>Sign in or create an account</Button></> : !error && noStories ? <form className="auth-form" onSubmit={async e => { e.preventDefault(); try { await createNovel(emptyTitle, 'Fantasy'); } catch (error:any) { setError(error.message); } }}><input aria-label="First story title" placeholder="Give your first story a title" value={emptyTitle} onChange={e => setEmptyTitle(e.target.value)}/><Button variant="primary" type="submit">Create story</Button></form> : error && <Button onClick={load}>Try again</Button>}</div>;
  const activeNav = navigation.find(n => n.id === view)!;
  const badge = (id:string) => id === 'characters' ? story.stats.characters : id === 'secrets' ? story.stats.secrets : id === 'branches' ? story.stats.branches : undefined;
  const context = {story,novels,view,navigate,mutate,refresh,toast,openEntity,openChapter,chapterRequest,openModal,selectBranch,selectNovel,createNovel};
  return <AppContext.Provider value={context}><div className="app-shell"><a className="skip-link" href="#workspace-main" onClick={event => { event.preventDefault(); document.getElementById('workspace-main')?.focus(); }}>Skip to content</a><aside ref={sidebarRef} id="workspace-navigation" role={mobileNav ? 'dialog' : undefined} aria-modal={mobileNav ? true : undefined} aria-label="Workspace navigation" className={`sidebar ${mobileNav ? 'open' : ''}`}><button className="mobile-nav-close icon-button" aria-label="Close navigation" onClick={() => setMobileNav(false)}><X size={20}/></button><button className="brand" onClick={() => navigate('overview')}><img className="brand-lockup" src="/assets/brand-logo.png" alt="Inkverse AI"/></button><div className="workspace-switcher"><span className="workspace-label">YOUR WORKSPACE</span><button className="project-switch" aria-expanded={projectMenu} aria-controls="workspace-project-menu" onClick={() => setProjectMenu(!projectMenu)}><img src={story.cover} alt="Story cover"/><span><strong>{story.title}</strong><small>Personal project</small></span><ChevronDown size={15}/></button>{projectMenu && <div id="workspace-project-menu" className="project-menu"><div className="menu-label">YOUR STORIES</div>{novels.map(n => <button key={n.id} onClick={() => selectNovel(n.id).catch((error: any) => toast(error.message, 'error'))}><img src={n.cover} alt=""/><span>{n.title}</span>{n.id === story.id && <Check size={15}/>}</button>)}<button className="new-story" onClick={() => openModal('newNovel')}><Plus size={16}/>Create a new story</button></div>}<div className="mobile-branch-switcher"><button aria-expanded={branchMenu} aria-controls="workspace-mobile-branch-menu" onClick={() => setBranchMenu(!branchMenu)}><GitBranch size={16}/><span><small>Story branch</small><strong>{story.branchName}</strong></span><ChevronDown size={15}/></button>{branchMenu && <div id="workspace-mobile-branch-menu" className="branch-menu mobile-branch-menu"><div className="menu-label">STORYLINES</div>{story.branches.filter(b => b.status !== 'archived' || b.id === story.branchId).map(b => <button key={b.id} onClick={() => selectBranch(b.id).then(() => setMobileNav(false)).catch((error: any) => toast(error.message, 'error'))}><GitBranch size={15}/><span>{b.name}</span>{b.id === story.branchId && <Check size={15}/>}</button>)}</div>}</div></div><nav className="navigation" aria-label="Workspace sections">{navigationGroups.map(group => <div className="nav-group" key={group}><div className="nav-group-label">{group}</div>{navigation.filter(n => n.group === group).map(item => <button key={item.id} aria-current={view === item.id ? 'page' : undefined} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)}><item.icon size={18} strokeWidth={1.7}/><span>{item.label}</span>{badge(item.id) !== undefined && <b>{badge(item.id)}</b>}{item.id === 'lab' && <i className="nav-new">NEW</i>}</button>)}</div>)}</nav><div className="sidebar-bottom"><div className="engine-card"><span className="engine-symbol"><Sparkles size={17}/></span><div><strong>Your story, connected.</strong><span><i/>{provider === 'local' ? 'Local story engine ready' : 'AI engine connected'}</span></div><ArrowUpRight size={14}/></div><button className="nav-item secondary-nav" onClick={() => openModal('story')}><Settings2 size={18}/><span>Workspace settings</span></button><button className="nav-item secondary-nav" onClick={() => navigate('landing')}><Sparkles size={18}/><span>Explore Inkverse</span></button><button className="nav-item secondary-nav" onClick={() => openModal('help')}><CircleHelp size={18}/><span>Help & shortcuts</span><span className="shortcut-hint">?</span></button><div className="sidebar-profile"><span className="profile-avatar">{(user?.name || 'S').slice(0,1).toUpperCase()}</span><div><strong>{user ? user.name : 'Storyteller'}</strong><small>{user ? (user.role === 'reader' ? 'Reader preference' : user.role === 'writer' ? 'Writer preference' : 'Writer + Reader') : (accountsEnabled ? 'Not signed in' : 'Local workspace')}</small></div><button title="Account settings" onClick={() => navigate('account')}><ChevronDown size={16}/></button></div></div></aside>{mobileNav && <button className="mobile-backdrop" aria-label="Close navigation overlay" tabIndex={-1} onClick={() => setMobileNav(false)}/>}<div className="main-shell"><header className="topbar"><div className="topbar-left"><IconButton icon={Menu} label="Open navigation" className="mobile-menu" aria-expanded={mobileNav} aria-controls="workspace-navigation" onClick={() => setMobileNav(true)}/><button className="breadcrumb-home" onClick={() => navigate('overview')}>Workspace</button><ChevronRight size={13}/><span>{story.title}</span><span className="topbar-divider"/><div className="branch-switcher"><button aria-expanded={branchMenu} aria-controls="workspace-branch-menu" onClick={() => setBranchMenu(!branchMenu)}><GitBranch size={14}/><span>{story.branchName}</span><ChevronDown size={13}/></button>{branchMenu && <div id="workspace-branch-menu" className="branch-menu"><div className="menu-label">STORYLINES</div>{story.branches.filter(b => b.status !== 'archived' || b.id === story.branchId).map(b => <button key={b.id} onClick={() => selectBranch(b.id).catch((error: any) => toast(error.message, 'error'))}><GitBranch size={15}/><span>{b.name}</span>{b.id === story.branchId && <Check size={15}/>}</button>)}</div>}</div></div><div className="topbar-right"><div className="global-search"><button className="global-search-button" aria-label="Search anything" aria-keyshortcuts="Control+k Meta+k" title="Search anything (Ctrl or Command K)" onClick={() => openModal('search')}><Search size={16}/><span>Search anything…</span></button><kbd aria-hidden="true">⌘ K</kbd></div><button className="notification-button" title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button><button className="notification-button" title="Continuity notifications" aria-label="Continuity notifications" onClick={() => openModal('conflicts')}><Bell size={19}/>{story.conflicts.length > 0 && <i/>}</button><span className="topbar-divider"/><button className="topbar-avatar" title={user ? `Signed in as ${user.name}` : 'Workspace settings'} onClick={() => navigate('account')}>{(user?.name || 'S').slice(0,1).toUpperCase()}</button></div></header><main id="workspace-main" tabIndex={-1} aria-label={activeNav?.label} key={`${story.id}:${story.branchId}`} className={`main-content view-${view}`}><Suspense fallback={<RouteLoading/>}>{view === 'overview' && <Overview/>}{view === 'graph' && <GraphPage/>}{view === 'characters' && <CharactersPage/>}{view === 'secrets' && <SecretsPage/>}{view === 'timeline' && <TimelinePage/>}{view === 'branches' && <BranchesPage/>}{view === 'writing' && <WritingPage/>}{view === 'aiStudio' && <AiStudioPage/>}{view === 'lab' && <CharacterLabPage/>}{view === 'world' && <WorldPage/>}{view === 'assets' && <AssetsPage/>}{view === 'journal' && <JournalPage notify={toast}/>}{view === 'consistency' && <ConsistencyPage/>}{view === 'plot' && <PlotBoardPage/>}{view === 'memory' && <MemoryPage/>}{view === 'intelligence' && <IntelligencePage/>}{view === 'worlds3d' && <WorldBuilderPage/>}{view === 'characters3d' && <CharacterStudioPage/>}{view === 'network' && <RelationshipNetPage/>}{view === 'scenes3d' && <SceneComposerPage/>}{view === 'assets3d' && <AssetLibraryPage/>}{view === 'timeline3d' && <Timeline3DPage/>}{view === 'lock' && <ConsistencyLockPage/>}{view === 'animatic' && <AnimaticPage/>}{view === 'rooms' && <RoomsPage/>}{view === 'community' && <CommunityPage/>}{view === 'imageStudio' && <ImageStudioPage/>}{view === 'mangaStudio' && <MangaStudioPage/>}</Suspense></main></div></div>{modal && <Suspense fallback={null}><Modals type={modal.type} payload={modal.payload} onClose={() => setModal(null)}/></Suspense>} {toastMessage && <div className={`toast ${toastMessage.type}`} role={toastMessage.type === 'error' ? 'alert' : 'status'}><span>{toastMessage.type === 'error' ? <X size={17}/> : toastMessage.type === 'info' ? <Sparkles size={17}/> : <Check size={17}/>}</span>{toastMessage.message}<button aria-label="Dismiss notification" onClick={() => setToastMessage(null)}><X size={15}/></button></div>}</AppContext.Provider>;
}
