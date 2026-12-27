/**
 * Phase 3 — Character Lab API client.
 *
 * Every function is story-scoped. Vault calls are author-only on the server;
 * nothing here ever runs against a reader/public endpoint.
 */
import { api } from '../../api';

export type LabIdentity = Record<string, string> & { name: string; role?: string };
export type LabPsychology = Record<string, string>;
export type LabVisual = { portrait: string; clothing: string; hairstyle: string; expressions: string; proportions: string; notes: string; updatedAt: string | null };
export type LabField = { key: string; label: string; max: number; multiline?: boolean; hint?: string };
export type Simulation = {
  id: string; question: string; answer: string; reasoning: string[];
  grounding: { label: string; value: string }[]; mode: 'local' | 'ai';
  provider: string; model: string | null; chapter: number | null; created: string; latencyMs: number | null;
};
export type LabPayload = {
  character: { id: string; name: string; role: string; avatar: string | null; type: string };
  identity: LabIdentity;
  identityFields: LabField[];
  psychology: LabPsychology;
  psychologyFields: LabField[];
  visual: LabVisual;
  visualFields: string[];
  referencePrompt: string;
  simulations: Simulation[];
  secretKinds: string[];
  relationshipKinds: string[];
  summary: { vaultSecrets: number; ownedSecrets: number; relationships: number; simulations: number };
};

export type VaultCharacter = { id: string; name: string; role: string; avatar: string | null; type: string };
export type VaultSecret = {
  id: string; title: string; kind: string; description: string;
  revealConditions: string; revealChapter: number | null; revealedChapter: number | null;
  revealed: boolean; relatedEvents: { id: string; title: string; chapter: number }[];
  knowers: VaultCharacter[]; suspects: VaultCharacter[]; unaware: VaultCharacter[];
  evidence: VaultCharacter[]; misinformed: VaultCharacter[];
  knowledge: Record<string, string>; storyEvents: string[]; notes: string;
  created: string | null; updated: string | null;
};
export type VaultPayload = {
  secrets: VaultSecret[];
  kinds: string[];
  characters: VaultCharacter[];
  events: { id: string; title: string; chapter: number }[];
  stats: { total: number; hidden: number; revealed: number };
};

export type GraphEdge = {
  id: string; from: string; to: string; kind: string; label: string; description: string;
  strength: number | null; sinceChapter: number; atChapter: number; secret: boolean;
  history: { chapter: number; kind: string; label: string; note: string }[];
};
export type GraphPayload = {
  nodes: { id: string; name: string; role: string; avatar: string | null; color: string | null; connections: number }[];
  edges: GraphEdge[];
  kinds: string[];
  chapters: number[];
  chapter: number | null;
};

const base = (novelId: string, characterId?: string) => `/novels/${encodeURIComponent(novelId)}${characterId ? `/characters/${encodeURIComponent(characterId)}` : ''}`;
const branch = (branchId?: string) => (branchId ? `?branchId=${encodeURIComponent(branchId)}` : '');

export const KNOWLEDGE_STATES = ['Knows', 'Suspects', 'Has evidence', 'Misunderstands', 'Does not know'] as const;

export const characterLabApi = {
  lab: (novelId: string, characterId: string, branchId?: string) => api<LabPayload>(`${base(novelId, characterId)}/lab${branch(novelId ? branchId : undefined)}`),
  saveIdentity: (novelId: string, characterId: string, identity: LabIdentity, branchId?: string) =>
    api<{ identity: LabIdentity; referencePrompt: string }>(`${base(novelId, characterId)}/lab/identity`, { method: 'PUT', body: JSON.stringify({ ...identity, ...(branchId ? { branchId } : {}) }) }),
  generatePsychology: (novelId: string, characterId: string, mode: 'auto' | 'ai' | 'local', branchId?: string) =>
    api<{ psychology: LabPsychology; mode: string; provider: string }>(`${base(novelId, characterId)}/lab/psychology/generate`, { method: 'POST', body: JSON.stringify({ mode, ...(branchId ? { branchId } : {}) }) }),
  savePsychology: (novelId: string, characterId: string, psychology: LabPsychology, branchId?: string) =>
    api<{ psychology: LabPsychology; referencePrompt: string }>(`${base(novelId, characterId)}/lab/psychology`, { method: 'PUT', body: JSON.stringify({ ...psychology, ...(branchId ? { branchId } : {}) }) }),
  simulate: (novelId: string, characterId: string, question: string, mode: 'auto' | 'ai' | 'local', branchId?: string) =>
    api<{ simulation: Simulation; history: Simulation[] }>(`${base(novelId, characterId)}/lab/simulate`, { method: 'POST', body: JSON.stringify({ question, mode, ...(branchId ? { branchId } : {}) }) }),
  saveVisual: (novelId: string, characterId: string, visual: Partial<LabVisual>, branchId?: string) =>
    api<{ visual: LabVisual; referencePrompt: string }>(`${base(novelId, characterId)}/lab/visual`, { method: 'PUT', body: JSON.stringify({ ...visual, ...(branchId ? { branchId } : {}) }) }),

  vault: (novelId: string, branchId?: string) => api<VaultPayload>(`${base(novelId)}/vault${branch(branchId)}`),
  createSecret: (novelId: string, secret: Record<string, unknown>, branchId?: string) =>
    api<{ secret: VaultSecret }>(`${base(novelId)}/vault`, { method: 'POST', body: JSON.stringify({ ...secret, ...(branchId ? { branchId } : {}) }) }),
  updateSecret: (novelId: string, secretId: string, patch: Record<string, unknown>, branchId?: string) =>
    api<{ secret: VaultSecret }>(`${base(novelId)}/vault/${encodeURIComponent(secretId)}`, { method: 'PATCH', body: JSON.stringify({ ...patch, ...(branchId ? { branchId } : {}) }) }),
  deleteSecret: (novelId: string, secretId: string, branchId?: string) =>
    api<{ ok: boolean }>(`${base(novelId)}/vault/${encodeURIComponent(secretId)}`, { method: 'DELETE', body: JSON.stringify({ ...(branchId ? { branchId } : {}) }) }),

  graph: (novelId: string, chapter?: number | null, branchId?: string) => {
    const params = new URLSearchParams();
    if (branchId) params.set('branchId', branchId);
    if (chapter) params.set('chapter', String(chapter));
    const query = params.toString();
    return api<GraphPayload>(`${base(novelId)}/relationship-graph${query ? `?${query}` : ''}`);
  },
  evolve: (novelId: string, relationshipId: string, change: { chapter: number; kind: string; label: string; note?: string }, branchId?: string) =>
    api<{ relationship: GraphEdge; graph: GraphPayload }>(`${base(novelId)}/relationships/${encodeURIComponent(relationshipId)}/evolve`, { method: 'POST', body: JSON.stringify({ ...change, ...(branchId ? { branchId } : {}) }) }),

  portrait: (novelId: string, characterId: string, branchId?: string) =>
    api(`${base(novelId, characterId)}/portrait`, { method: 'POST', body: JSON.stringify({ style: 'Cinematic character portrait, consistent with the character reference', ...(branchId ? { branchId } : {}) }) }),
};
