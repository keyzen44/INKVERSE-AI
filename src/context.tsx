import { createContext, useContext } from 'react';
import type { Story, NovelSummary, View, Entity, Chapter } from './types';
export interface AppContextValue { story: Story; novels: NovelSummary[]; view: View; navigate: (view: View) => void; mutate: (path: string, method?: string, body?: Record<string, any>) => Promise<Story>; refresh: (branchId?: string) => Promise<void>; toast: (message: string, type?: 'success' | 'error' | 'info') => void; openEntity: (entity: Entity | string) => void; openChapter: (chapter?: Chapter) => void; openModal: (type: string, payload?: any) => void; selectBranch: (id: string) => Promise<void>; selectNovel: (id: string) => Promise<void>; createNovel: (title: string, genre: string, description?: string) => Promise<void>; }
export const AppContext = createContext<AppContextValue | null>(null);
export const useApp = () => { const context = useContext(AppContext); if (!context) throw new Error('App context unavailable'); return context; };
