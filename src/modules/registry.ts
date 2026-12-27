/**
 * Domain registry — the single description of Inkverse AI's application
 * modules. The navigation, the dashboard's cross-links and the docs are all
 * derived from here, so adding a surface means updating one list instead of
 * hunting through the shell.
 *
 * Each module folder (./auth, ./profile, ./home, …) owns its typed API client
 * and its shared types; this registry owns the routing relationships between
 * modules and the views that implement them.
 */
import {
  Aperture, BookHeart, BookOpen, BookOpenText, Boxes, Brain, BrainCircuit, Clapperboard, Clock3, Feather, Film, GitBranch, Globe2, Home,
  Image, KeyRound, LayoutDashboard, MessageCircle, MessagesSquare, Milestone, Mountain, Network,
  PersonStanding, ShieldAlert, ShieldCheck, UserRound, Users, UsersRound, Wand2, Watch, Waypoints,
  type LucideIcon,
} from 'lucide-react';
import type { View } from '../types';

export type DomainId =
  | 'auth' | 'profile' | 'home' | 'reader' | 'writer' | 'characters'
  | 'world' | 'manga' | 'ai' | 'journal' | 'publishing' | 'notifications';

export interface DomainModule {
  id: DomainId;
  label: string;
  description: string;
  /** Views that implement the domain (first entry is the primary surface). */
  views: View[];
  /** Server module(s) that back the domain — used by docs and honesty checks. */
  server: string[];
}

export const domains: DomainModule[] = [
  { id: 'home', label: 'Dashboard', description: 'Personalised home: continue writing, recent work, reading and quick actions.', views: ['dashboard', 'overview'], server: ['foundation.js'] },
  { id: 'auth', label: 'Authentication', description: 'Registration, login, recovery, verification and session management.', views: ['account'], server: ['accounts.js', 'security.js'] },
  { id: 'profile', label: 'User profiles', description: 'Public profile fields and saved workspace/reader/writing preferences.', views: ['account'], server: ['foundation.js', 'accounts.js'] },
  { id: 'writer', label: 'Writer Studio', description: 'Chapters, drafts, revisions, branches, plot board, writing rooms and advanced creative intelligence.', views: ['writing', 'aiStudio', 'graph', 'timeline', 'branches', 'plot', 'rooms', 'consistency', 'lock', 'memory', 'intelligence'], server: ['index.js', 'engine.js', 'intelligence.js', 'creative-intelligence.js', 'creative-analysis.js', 'creative-generators.js', 'ai-tasks.js', 'rooms.js', 'writing-studio.js'] },
  { id: 'characters', label: 'Character Lab', description: 'Character profiles, interviews, relationships and the 3D studio.', views: ['characters', 'characters3d', 'lab', 'network', 'secrets'], server: ['characters.js', 'companion.js', 'studio3d.js'] },
  { id: 'world', label: 'World Builder', description: 'Lore, locations, timelines, 3D worlds and cinematic scenes.', views: ['world', 'worlds3d', 'scenes3d', 'timeline3d', 'animatic'], server: ['studio3d.js', 'index.js'] },
  { id: 'manga', label: 'Manga & image studio', description: 'Prose-to-manga storyboards, illustrated panels, speech bubbles, narration, sound effects, page composition, cover concepts, character art and scene illustrations.', views: ['mangaStudio', 'assets', 'assets3d', 'imageStudio'], server: ['manga.js', 'manga-studio.js', 'visuals.js', 'image-studio.js', 'image-providers.js'] },
  { id: 'ai', label: 'AI Creative Engine', description: 'Provider configuration, generation modes, memory retrieval, per-task models and quality guards.', views: ['writing', 'aiStudio', 'lab', 'intelligence'], server: ['providers.js', 'engine.js', 'memory.js', 'writing-studio.js', 'rough-work.js', 'creative-intelligence.js', 'ai-tasks.js'] },
  { id: 'journal', label: 'Personal Journal', description: 'Owner-only entries, sharing, consent-gated reflection and export.', views: ['journal'], server: ['journal.js'] },
  { id: 'reader', label: 'Reader experience', description: 'Discovery, novel and manga reading, library, history, reading lists, community and reviews.', views: ['reader', 'community'], server: ['reader.js', 'reader-universe.js', 'community.js', 'manga.js'] },
  { id: 'publishing', label: 'Publishing', description: 'Draft and publish stories, schedule chapters, update published text, unpublish and share preview links.', views: ['overview'], server: ['index.js', 'studio.js', 'reader.js', 'reader-universe.js'] },
  { id: 'notifications', label: 'Notifications', description: 'Reader/writer events, unread counts and read state.', views: ['dashboard'], server: ['reader.js', 'jobs.js'] },
];

export const domainOfView = (view: View): DomainModule | undefined => domains.find(domain => domain.views.includes(view));

export interface NavItem {
  id: View;
  label: string;
  icon: LucideIcon;
  group: NavGroup;
  badge?: 'characters' | 'secrets' | 'branches';
  hint?: string;
}

export type NavGroup = 'WORKSPACE' | 'STORY' | 'PEOPLE & WORLD' | '3D STUDIOS' | 'PERSONAL';

export const navigationGroups: NavGroup[] = ['WORKSPACE', 'STORY', 'PEOPLE & WORLD', '3D STUDIOS', 'PERSONAL'];

export const navigation: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: Home, group: 'WORKSPACE', hint: 'Your personalised home' },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'STORY' },
  { id: 'writing', label: 'Writing studio', icon: Feather, group: 'STORY' },
  { id: 'aiStudio', label: 'AI studio', icon: Wand2, group: 'STORY', hint: 'Tools, structure, versions' },
  { id: 'graph', label: 'Story graph', icon: Network, group: 'STORY' },
  { id: 'timeline', label: 'Timeline', icon: Clock3, group: 'STORY' },
  { id: 'branches', label: 'Story branches', icon: GitBranch, group: 'STORY', badge: 'branches' },
  { id: 'plot', label: 'Plot board', icon: Milestone, group: 'STORY' },
  { id: 'intelligence', label: 'Creative intelligence', icon: BrainCircuit, group: 'STORY', hint: 'Twists, what-ifs, endings, clues and critique' },
  { id: 'imageStudio', label: 'Image studio', icon: Aperture, group: 'STORY', hint: 'Covers, character art, scenes' },
  { id: 'mangaStudio', label: 'Manga studio', icon: BookOpenText, group: 'STORY', hint: 'Prose to panels, bubbles, export' },
  { id: 'rooms', label: 'Writing rooms', icon: MessagesSquare, group: 'STORY' },
  { id: 'characters', label: 'Characters', icon: Users, group: 'PEOPLE & WORLD', badge: 'characters' },
  { id: 'lab', label: 'Character lab', icon: MessageCircle, group: 'PEOPLE & WORLD', hint: 'Identity, psychology, vault, simulation' },
  { id: 'characters3d', label: '3D character creator', icon: PersonStanding, group: 'PEOPLE & WORLD' },
  { id: 'world', label: 'World bible', icon: BookOpen, group: 'PEOPLE & WORLD' },
  { id: 'worlds3d', label: '3D world builder', icon: Mountain, group: 'PEOPLE & WORLD' },
  { id: 'secrets', label: 'Secrets & knowledge', icon: KeyRound, group: 'PEOPLE & WORLD', badge: 'secrets' },
  { id: 'consistency', label: 'Story consistency', icon: ShieldAlert, group: 'PEOPLE & WORLD' },
  { id: 'lock', label: 'Consistency lock', icon: ShieldCheck, group: 'PEOPLE & WORLD' },
  { id: 'scenes3d', label: 'Scene composer', icon: Clapperboard, group: '3D STUDIOS' },
  { id: 'timeline3d', label: '3D timeline', icon: Watch, group: '3D STUDIOS' },
  { id: 'animatic', label: 'Animatic preview', icon: Film, group: '3D STUDIOS' },
  { id: 'assets3d', label: '3D asset library', icon: Boxes, group: '3D STUDIOS' },
  { id: 'network', label: 'Relationship network', icon: Waypoints, group: '3D STUDIOS' },
  { id: 'assets', label: 'Assets & visuals', icon: Image, group: '3D STUDIOS' },
  { id: 'memory', label: 'Project memory', icon: Brain, group: 'PERSONAL' },
  { id: 'journal', label: 'Personal journal', icon: BookHeart, group: 'PERSONAL' },
  { id: 'reader', label: 'Discover stories', icon: Globe2, group: 'PERSONAL' },
  { id: 'community', label: 'Community', icon: UsersRound, group: 'PERSONAL' },
  { id: 'account', label: 'Account settings', icon: UserRound, group: 'PERSONAL' },
];
