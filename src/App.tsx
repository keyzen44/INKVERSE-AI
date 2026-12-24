import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BookOpenText, BookOpen, ChevronDown, ChevronRight, CircleHelp, Feather, GitBranch, Image, LayoutDashboard, LockKeyhole, Menu, MessageCircle, Network, Plus, Search, Settings2, Sparkles, Users, X, Clock3, Check, ArrowUpRight } from 'lucide-react';
import { api, getApiToken, setApiToken, storyApi } from './api';
import { AppContext } from './context';
import type { Entity, Chapter, NovelSummary, Story, View } from './types';
import Overview from './Overview';
import GraphPage from './Graph';
import CharactersPage from './Characters';
import SecretsPage from './Secrets';
import TimelinePage from './Timeline';
import BranchesPage from './Branches';
import WritingPage from './Writing';
import LabPage from './Lab';
import { AssetsPage, WorldPage } from './Extras';
import Modals from './Modals';
import { Badge, Button, IconButton } from './ui';

const navigation = [
  { id:'overview', label:'Overview', icon:LayoutDashboard, group:'WORKSPACE' },
  { id:'graph', label:'Story graph', icon:Network, group:'WORKSPACE' },
  { id:'characters', label:'Characters', icon:Users, group:'WORKSPACE' },
  { id:'secrets', label:'Secrets & knowledge', icon:LockKeyhole, group:'WORKSPACE' },
  { id:'timeline', label:'Timeline', icon:Clock3, group:'WORKSPACE' },
  { id:'branches', label:'Story branches', icon:GitBranch, group:'WORKSPACE' },
  { id:'writing', label:'Writing studio', icon:Feather, group:'CREATE' },
  { id:'lab', label:'Character lab', icon:MessageCircle, group:'CREATE' },
  { id:'world', label:'World bible', icon:BookOpen, group:'CREATE' },
  { id:'assets', label:'Assets & visuals', icon:Image, group:'CREATE' },
] as const;
const viewFromHash = (): View => { const value = window.location.hash.replace('#',''); return navigation.some(n => n.id === value) ? value as View : 'overview'; };

export default function App() {
  const [story,setStory] = useState<Story | null>(null);
  const storyRef = useRef<Story | null>(null); storyRef.current = story;
  const [novels,setNovels] = useState<NovelSummary[]>([]);
  const [view,setView] = useState<View>(viewFromHash);
  const [modal,setModal] = useState<{type:string;payload?:any} | null>(null);
  const [projectMenu,setProjectMenu] = useState(false);
  const [branchMenu,setBranchMenu] = useState(false);
  const [mobileNav,setMobileNav] = useState(false);
  const [toastMessage,setToastMessage] = useState<{message:string;type:string} | null>(null);
  const [error,setError] = useState('');
  const [authRequired,setAuthRequired] = useState(false);
  const [token,setToken] = useState(getApiToken);
  const [provider,setProvider] = useState('local');
  const toast = useCallback((message:string,type='success') => { setToastMessage({message,type}); },[]);
  useEffect(() => { if (!toastMessage) return; const timer = setTimeout(() => setToastMessage(null),4000); return () => clearTimeout(timer); },[toastMessage]);
  const load = async () => { try { setError(''); const list = await api<NovelSummary[]>('/novels'); setNovels(list); const remembered = localStorage.getItem('inkverse.novel'); const id = list.find(n => n.id === remembered)?.id || list[0]?.id; if (id) { const current = await api<Story>(`/novels/${encodeURIComponent(id)}`); setStory(current); } else setError('No stories are available for this token.'); setAuthRequired(false); const health = await api('/health'); setProvider(health.provider); } catch(e:any) { setError(e.message); if (e.status === 401) setAuthRequired(true); } };
  useEffect(() => { load(); },[]);
  useEffect(() => { const hash = () => setView(viewFromHash()); window.addEventListener('hashchange',hash); const key = (e:KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setModal({type:'search'}); } if (e.key === 'Escape') { setProjectMenu(false); setBranchMenu(false); setMobileNav(false); } }; window.addEventListener('keydown',key); return () => { window.removeEventListener('hashchange',hash); window.removeEventListener('keydown',key); }; },[]);
  const navigate = (next:View) => { setView(next); window.location.hash = next; setMobileNav(false); window.scrollTo({top:0,behavior:'instant'}); };
  const refresh = async (branchId?:string) => { if (!story) return; const current = await storyApi(story.id,branchId || story.branchId).get(); if (storyRef.current?.id === story.id && storyRef.current?.branchId === story.branchId) setStory(current); };
  const mutate = async (path:string,method='POST',body:Record<string,any>={}) => { if (!story) throw new Error('Story is still loading.'); const result = await storyApi(story.id,story.branchId).mutate(path,method,body); const stillCurrent = storyRef.current?.id === story.id && storyRef.current?.branchId === story.branchId; if (stillCurrent && result.data && path.endsWith('/merge') && result.branchId !== story.branchId) await refresh(story.branchId); else if (stillCurrent && result.data) setStory(result); else if (stillCurrent) await refresh(); const list = await api<NovelSummary[]>('/novels'); setNovels(list); return result; };
  const selectBranch = async (id:string) => { if (!story) return; const result = await api<Story>(`/novels/${story.id}/branches/${id}/select`,{method:'POST',body:JSON.stringify({})}); setStory(result); setBranchMenu(false); };
  const selectNovel = async (id:string) => { const result = await api<Story>(`/novels/${id}`); setStory(result); localStorage.setItem('inkverse.novel',id); setProjectMenu(false); navigate('overview'); };
  const createNovel = async (title:string,genre:string,description?:string) => { const result = await api<Story>('/novels',{method:'POST',body:JSON.stringify({title,genre,description})}); setStory(result); localStorage.setItem('inkverse.novel',result.id); setNovels(await api('/novels')); navigate('overview'); };
  const openModal = (type:string,payload?:any) => { setModal({type,payload}); setProjectMenu(false); setBranchMenu(false); };
  const openEntity = (entity:Entity|string) => { const found = typeof entity === 'string' ? story?.data.entities.find(e => e.id === entity) : entity; if (found) openModal('entity',found); };
  const openChapter = (chapter?:Chapter) => { if (chapter) sessionStorage.setItem('inkverse.chapter',chapter.id); navigate('writing'); };
  if (!story) return <div className="loading-screen"><img src="/favicon.svg" alt="Inkverse"/><h1>Inkverse <span>AI</span></h1><p>{error || 'Connecting your imagination…'}</p>{authRequired ? <form className="auth-form" onSubmit={e => { e.preventDefault(); setApiToken(token); load(); }}><label htmlFor="workspace-token">Workspace access token</label><input id="workspace-token" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)}/><Button variant="primary" type="submit">Unlock workspace</Button></form> : error && <Button onClick={load}>Try again</Button>}</div>;
  const activeNav = navigation.find(n => n.id === view)!;
  const badge = (id:string) => id === 'characters' ? story.stats.characters : id === 'secrets' ? story.stats.secrets : id === 'branches' ? story.stats.branches : undefined;
  const context = {story,novels,view,navigate,mutate,refresh,toast,openEntity,openChapter,openModal,selectBranch,selectNovel,createNovel};
  return <AppContext.Provider value={context}><div className="app-shell"><aside className={`sidebar ${mobileNav ? 'open' : ''}`}><button className="brand" onClick={() => navigate('overview')}><img src="/favicon.svg" alt=""/><span>Inkverse</span><b>AI</b></button><div className="workspace-switcher"><span className="workspace-label">YOUR WORKSPACE</span><button className="project-switch" onClick={() => setProjectMenu(!projectMenu)}><img src={story.cover} alt="Story cover"/><span><strong>{story.title}</strong><small>Personal project</small></span><ChevronDown size={15}/></button>{projectMenu && <div className="project-menu"><div className="menu-label">YOUR STORIES</div>{novels.map(n => <button key={n.id} onClick={() => selectNovel(n.id).catch((error: any) => toast(error.message, 'error'))}><img src={n.cover} alt=""/><span>{n.title}</span>{n.id === story.id && <Check size={15}/>}</button>)}<button className="new-story" onClick={() => openModal('newNovel')}><Plus size={16}/>Create a new story</button></div>}</div><nav className="navigation">{['WORKSPACE','CREATE'].map(group => <div className="nav-group" key={group}><div className="nav-group-label">{group}</div>{navigation.filter(n => n.group === group).map(item => <button key={item.id} aria-label={item.label} aria-current={view === item.id ? 'page' : undefined} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)}><item.icon size={18} strokeWidth={1.7}/><span>{item.label}</span>{badge(item.id) !== undefined && <b>{badge(item.id)}</b>}{item.id === 'lab' && <i className="nav-new">NEW</i>}</button>)}</div>)}</nav><div className="sidebar-bottom"><div className="engine-card"><span className="engine-symbol"><Sparkles size={17}/></span><div><strong>Your story, connected.</strong><span><i/>{provider === 'local' ? 'Local story engine ready' : 'AI engine connected'}</span></div><ArrowUpRight size={14}/></div><button className="nav-item secondary-nav" onClick={() => openModal('story')}><Settings2 size={18}/><span>Workspace settings</span></button><button className="nav-item secondary-nav" onClick={() => openModal('help')}><CircleHelp size={18}/><span>Help & shortcuts</span><span className="shortcut-hint">?</span></button><div className="sidebar-profile"><span className="profile-avatar">S</span><div><strong>Storyteller</strong><small>Personal workspace</small></div><button title="Workspace settings" onClick={() => openModal('story')}><ChevronDown size={16}/></button></div></div></aside>{mobileNav && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)}/>}<div className="main-shell"><header className="topbar"><div className="topbar-left"><IconButton icon={Menu} label="Open navigation" className="mobile-menu" onClick={() => setMobileNav(true)}/><button className="breadcrumb-home" onClick={() => navigate('overview')}>Workspace</button><ChevronRight size={13}/><span>{story.title}</span><span className="topbar-divider"/><div className="branch-switcher"><button onClick={() => setBranchMenu(!branchMenu)}><GitBranch size={14}/><span>{story.branchName}</span><ChevronDown size={13}/></button>{branchMenu && <div className="branch-menu"><div className="menu-label">STORYLINES</div>{story.branches.filter(b => b.status !== 'archived' || b.id === story.branchId).map(b => <button key={b.id} onClick={() => selectBranch(b.id).catch((error: any) => toast(error.message, 'error'))}><GitBranch size={15}/><span>{b.name}</span>{b.id === story.branchId && <Check size={15}/>}</button>)}</div>}</div></div><div className="topbar-right"><button className="global-search-button" aria-label="Search anything" onClick={() => openModal('search')}><Search size={16}/><span>Search anything…</span><kbd>⌘ K</kbd></button><button className="notification-button" title="Continuity notifications" aria-label="Continuity notifications" onClick={() => openModal('conflicts')}><Bell size={19}/>{story.conflicts.length > 0 && <i/>}</button><span className="topbar-divider"/><button className="topbar-avatar" title="Workspace settings" onClick={() => openModal('story')}>S</button></div></header><main key={`${story.id}:${story.branchId}`} className={`main-content view-${view}`}>{view === 'overview' && <Overview/>}{view === 'graph' && <GraphPage/>}{view === 'characters' && <CharactersPage/>}{view === 'secrets' && <SecretsPage/>}{view === 'timeline' && <TimelinePage/>}{view === 'branches' && <BranchesPage/>}{view === 'writing' && <WritingPage/>}{view === 'lab' && <LabPage/>}{view === 'world' && <WorldPage/>}{view === 'assets' && <AssetsPage/>}</main></div></div>{modal && <Modals type={modal.type} payload={modal.payload} onClose={() => setModal(null)}/>} {toastMessage && <div className={`toast ${toastMessage.type}`} role="status"><span>{toastMessage.type === 'error' ? <X size={17}/> : toastMessage.type === 'info' ? <Sparkles size={17}/> : <Check size={17}/>}</span>{toastMessage.message}<button aria-label="Dismiss notification" onClick={() => setToastMessage(null)}><X size={15}/></button></div>}</AppContext.Provider>;
}
