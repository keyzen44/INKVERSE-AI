import { useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, Brain, Check, ChevronRight, Eye, Flag, GitBranch, MessageCircle,
  Plus, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, Wand2,
} from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, PageHeading } from './ui';

/**
 * Phase 9 — Advanced AI Intelligence workspace.
 *
 * The page is deliberately explicit about the difference between:
 *   • a speculative draft (twists, what-ifs, endings, simulations),
 *   • a measured or heuristic observation (emotion, dialogue, critic), and
 *   • a change to the author's story (creating a branch, selecting an ending).
 * Only the third category is ever allowed to touch stored story structure, and
 * even then the original branch is preserved.
 */

type Tab = 'overview' | 'twists' | 'whatif' | 'endings' | 'clues' | 'emotion' | 'simulation' | 'dialogue' | 'critic' | 'memory';

interface TaskConfig { model: string; temperature: number | null; inheritedModel: string; inheritedTemperature: number; defaultTemperature: number; label: string; description: string }
interface CreativeOverview {
  counts: Record<string, number>;
  endingsSelected: string | null;
  canon: { chapter: number; chapters: { number: number; title: string }[]; characters: { id: string; name: string; role: string }[]; knownSecrets: string[]; hiddenSecretCount: number; unresolvedThreads: string[]; note: string };
  tasks: Record<string, TaskConfig>;
  provider: { text?: { configured?: boolean; provider?: string } };
  capabilities: { id: string; label: string; description: string }[];
  caveat: string;
}
interface Twist { id: string; title: string; summary: string; beats: string[]; whyItWorks?: string; canonBasis?: string[]; provider?: string; speculative: boolean }
interface Scenario { id: string; label: string; summary: string; consequences: string[]; canonRisk?: string; compareToCanon?: string; provider?: string }
interface Ending { id: string; title: string; summary: string; beats: string[]; tone: string; selected: boolean; notes?: string; provider?: string; createdAt?: string }
interface Clue { id: string; title: string; description: string; kind: string; source: string; sourceId?: string; plantedChapter: number | null; plannedChapter: number | null; revealedChapter: number | null; status: string; evidence: { chapter?: number; excerpt?: string }[]; risk: string; editable: boolean }
interface ClueResult { clues: Clue[]; summary: { total: number; planted: number; scheduled: number; open: number; due: number; revealed: number; unplanted: number; currentChapter: number }; caveat: string }
interface EmotionPoint { chapterId: string; chapter: number; title: string; words: number; valence: number; intensity: number; tension: number; dominantEmotion: string; confidence: string; evidence?: { note?: string } }
interface EmotionCharacter { characterId: string; name: string; role: string; label: string; change: number; spread: number; note: string; points: { chapter: number; emotionalStability: number | null; trust: number | null; confidence: number | null; motivation: number | null }[] }
interface EmotionGraph { points: EmotionPoint[]; characters: EmotionCharacter[]; overall: { valence: number; tension: number; chapters: number; words: number; peakTensionChapter: { chapter: number; title: string; tension: number } | null }; caveat: string }
interface Simulation { id: string; characterName: string; situation: string; prediction: string; reasoning: string[]; dialogue?: string; grounding: { label: string; value: string }[]; history: { id: string; chapter: number; title: string }[]; knowledge: { id: string; title: string }[]; constraints: string[]; confidence: string; provider: string; mode: string; chapter: number; createdAt?: string }
interface DialogueIssue { id: string; type: string; severity: string; area: string; message: string; evidence: string[]; question: string; confidence: string; caveat: string }
interface DialogueAnalysis { issues: DialogueIssue[]; voices: { characterId: string | null; name: string; styleProfile: string; fingerprint: { lines: number; avgWords: number; questions: number; exclamations: number; contractions: number; formal: number; slang: number }; expectedFormal: boolean; expectedCasual: boolean; examples: string[] }[]; summary: { quotes: number; speakers: number; unattributed: number; flagged: number; chapters: number; averageWordsPerLine: number }; caveat: string; aiReview?: { text: string; label: string } | null }
interface CriticFinding { id: string; area: string; observation: string; evidence: string; basis: string; confidence: string; question: string; type: string }
interface Critique { findings: CriticFinding[]; indicators: Record<string, { value: number; meaning: string; label: string; caveat: string }>; metrics: { words: number; sentences: number; avgSentenceWords: number; dialogueShare: number; readability: { fleschReadingEase: number; interpretation: string }; cliches: string[]; repeatedPhrases: { phrase: string; count: number }[] }; summary: { headline: string; openingQuestions: string[] }; framing: { subjective: boolean; objectiveClaims: boolean; note: string; disclaimer: string }; scope: { chapters: { id: string; number: number; title: string }[] }; provider: string; aiReflection?: { text: string; label: string } | null }
interface Optimization { suggestions: { id: string; type: string; title: string; reason: string; memoryIds: string[]; reversible: boolean; confidence: string }[]; stats: { total: number; active: number; suggested: number; pinned: number; duplicates: number; orphaned: number; candidates: number }; caveat: string }
interface ContextPreview { items: { id: string; kind: string; title: string; excerpt: string; score: number; reason: string; hidden: boolean }[]; promptLines: string; chapter: number; method: string; note: string }
interface BranchPlan { name: string; forkChapter: number; premise: string; choices: { id: string; label: string; summary: string; consequences: string[]; canonRisk: string; sceneBeat: string }[]; caveat: string }

const TABS: { id: Tab; label: string; icon: any; hint: string }[] = [
  { id: 'overview', label: 'Overview', icon: Brain, hint: 'What the AI knows, and what it must not assume' },
  { id: 'twists', label: 'Plot twists', icon: Sparkles, hint: 'Alternative developments rooted in canon' },
  { id: 'whatif', label: 'What-if', icon: GitBranch, hint: 'Explore consequences without changing the story' },
  { id: 'endings', label: 'Alternate endings', icon: Flag, hint: 'Ending versions kept beside the manuscript' },
  { id: 'clues', label: 'Foreshadowing', icon: Eye, hint: 'Clues, hints, mysteries and future reveals' },
  { id: 'emotion', label: 'Emotional graph', icon: Activity, hint: 'Emotional language across chapters' },
  { id: 'simulation', label: 'Character simulation', icon: MessageCircle, hint: 'Behaviour from personality, history and knowledge' },
  { id: 'dialogue', label: 'Dialogue analyzer', icon: MessageCircle, hint: 'Voice consistency and dialogue patterns' },
  { id: 'critic', label: 'AI critic', icon: ShieldCheck, hint: 'Structured, explicitly subjective critique' },
  { id: 'memory', label: 'Memory & models', icon: RefreshCw, hint: 'Context, summaries and model-per-task' },
];

const statusTone = (status: string) => status === 'revealed' ? 'teal' : status === 'due' ? 'amber' : status === 'scheduled' ? 'blue' : status === 'open' ? 'purple' : 'neutral';
const chapterLabel = (chapters: { number: number; title?: string }[], number: number | null, fallback = 'Not set') => {
  if (!number) return fallback;
  const chapter = chapters.find(item => Number(item.number) === Number(number));
  return chapter ? `Ch. ${number} · ${chapter.title || ''}` : `Ch. ${number}`;
};

export default function IntelligencePage() {
  const { story, toast, navigate } = useApp();
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<CreativeOverview | null>(null);
  const [loading, setLoading] = useState('');
  const [twists, setTwists] = useState<Twist[]>([]);
  const [twistPremise, setTwistPremise] = useState('');
  const [twistCount, setTwistCount] = useState(3);
  const [whatIf, setWhatIf] = useState('');
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [whatIfCount, setWhatIfCount] = useState(3);
  const [branchPlan, setBranchPlan] = useState<BranchPlan | null>(null);
  const [branchName, setBranchName] = useState('');
  const [endings, setEndings] = useState<Ending[]>([]);
  const [tone, setTone] = useState('fitting');
  const [endingCount, setEndingCount] = useState(3);
  const [clues, setClues] = useState<ClueResult | null>(null);
  const [clueForm, setClueForm] = useState({ title: '', kind: 'Clue', plantedChapter: '', plannedChapter: '', description: '' });
  const [emotion, setEmotion] = useState<EmotionGraph | null>(null);
  const [simulations, setSimulations] = useState<Simulation[]>([]);
  const [simForm, setSimForm] = useState({ characterId: '', situation: '', chapterId: '', mode: 'local' });
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [dialogue, setDialogue] = useState<DialogueAnalysis | null>(null);
  const [dialogueForm, setDialogueForm] = useState({ chapterId: '', text: '', ai: false });
  const [critique, setCritique] = useState<Critique | null>(null);
  const [criticForm, setCriticForm] = useState({ chapterId: '', focus: 'all', ai: false, text: '' });
  const [optimization, setOptimization] = useState<Optimization | null>(null);
  const [context, setContext] = useState<ContextPreview | null>(null);
  const [contextQuery, setContextQuery] = useState('');
  const [summaries, setSummaries] = useState<{ id: string; title: string; text: string; chapter: number }[]>([]);
  const [models, setModels] = useState<string[]>([]);
  const [taskModels, setTaskModels] = useState<Record<string, { model: string; temperature: string }>>({});
  const [providerConfigured, setProviderConfigured] = useState(false);

  const characters = useMemo(() => story.data.entities.filter(entity => entity.type === 'Character'), [story.data.entities]);
  const chapters = useMemo(() => [...story.data.chapters].sort((left, right) => left.number - right.number), [story.data.chapters]);

  const loadOverview = async () => {
    try {
      const result = await api<CreativeOverview>(`/novels/${story.id}/creative?branchId=${encodeURIComponent(story.branchId)}`);
      setOverview(result);
      setTaskModels(Object.fromEntries(Object.entries(result.tasks || {}).map(([id, task]) => [id, { model: task.model || '', temperature: task.temperature === null ? '' : String(task.temperature) }])));
      setProviderConfigured(Boolean(result.provider?.text?.configured));
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const loadClues = async () => {
    try { setClues(await api<ClueResult>(`/novels/${story.id}/creative/foreshadowing?branchId=${encodeURIComponent(story.branchId)}`)); }
    catch (error: any) { toast(error.message, 'error'); }
  };
  const loadEndings = async () => {
    try { setEndings((await api<{ endings: Ending[] }>(`/novels/${story.id}/creative/endings?branchId=${encodeURIComponent(story.branchId)}`)).endings); }
    catch (error: any) { toast(error.message, 'error'); }
  };
  const loadEmotion = async () => {
    try { setEmotion(await api<EmotionGraph>(`/novels/${story.id}/creative/emotional-graph?branchId=${encodeURIComponent(story.branchId)}`)); }
    catch (error: any) { toast(error.message, 'error'); }
  };
  const loadSimulations = async () => {
    try { setSimulations((await api<{ simulations: Simulation[] }>(`/novels/${story.id}/creative/simulations?branchId=${encodeURIComponent(story.branchId)}`)).simulations); }
    catch (error: any) { toast(error.message, 'error'); }
  };
  const loadModels = async () => {
    try {
      const runtime = await api<{ models: string[]; configured: boolean; taskConfig: Record<string, TaskConfig> }>('/ai/runtime');
      setModels(runtime.models || []);
      setProviderConfigured(runtime.configured);
      setTaskModels(Object.fromEntries(Object.entries(runtime.taskConfig || {}).map(([id, task]) => [id, { model: task.model || '', temperature: task.temperature === null ? '' : String(task.temperature) }])));
    } catch (error: any) { toast(error.message, 'error'); }
  };

  useEffect(() => {
    setOverview(null); setTwists([]); setScenarios([]); setEndings([]); setClues(null); setEmotion(null); setSimulations([]); setSimulation(null); setDialogue(null); setCritique(null); setOptimization(null); setContext(null); setSummaries([]);
    void Promise.all([loadOverview(), loadClues(), loadEndings(), loadEmotion(), loadSimulations(), loadModels()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.id, story.branchId]);

  useEffect(() => {
    if (simForm.characterId || !characters.length) return;
    setSimForm(current => ({ ...current, characterId: characters[0].id, chapterId: chapters.at(-1)?.id || '' }));
  }, [characters, chapters, simForm.characterId]);

  const run = async (key: string, action: () => Promise<void>) => {
    setLoading(key);
    try { await action(); } catch (error: any) { toast(error.message, 'error'); } finally { setLoading(''); }
  };

  const generateTwists = () => run('twists', async () => {
    const result = await api<{ twists: Twist[]; warning?: string; provider: string; filteredForCanon: number }>(`/novels/${story.id}/creative/twists`, { method: 'POST', body: JSON.stringify({ premise: twistPremise, count: twistCount, save: true, branchId: story.branchId }) });
    setTwists(result.twists);
    toast(result.warning || `${result.twists.length} speculative twists. ${result.filteredForCanon ? `${result.filteredForCanon} provider draft(s) were filtered because they touched a hidden secret.` : 'They are drafts, not canon.'}`, result.warning ? 'info' : 'success');
  });

  const exploreWhatIf = () => run('whatif', async () => {
    if (!whatIf.trim()) return toast('Describe the decision or change you want to explore.', 'error');
    const result = await api<{ scenarios: Scenario[]; warning?: string; originalStoryUnchanged: boolean; filteredForCanon: number }>(`/novels/${story.id}/creative/what-if`, { method: 'POST', body: JSON.stringify({ decision: whatIf, count: whatIfCount, save: true, branchId: story.branchId }) });
    setScenarios(result.scenarios);
    setBranchPlan(null);
    toast(result.warning || `${result.scenarios.length} consequence paths. The manuscript is unchanged.`, result.warning ? 'info' : 'success');
  });

  const planBranch = () => run('branch-plan', async () => {
    if (!whatIf.trim()) return toast('Describe the decision first.', 'error');
    const result = await api<{ plan: BranchPlan }>(`/novels/${story.id}/creative/branch-plan`, { method: 'POST', body: JSON.stringify({ decision: whatIf, chapterId: chapters.at(-1)?.id || null, branchId: story.branchId }) });
    setBranchPlan(result.plan);
    setBranchName(result.plan.name);
    toast('Branch plan ready. Nothing has been copied or changed yet.');
  });

  const createBranch = () => run('create-branch', async () => {
    if (!branchPlan) return;
    const result = await api<{ branch: { id: string; name: string } }>(`/novels/${story.id}/creative/branch-plan`, { method: 'POST', body: JSON.stringify({ decision: whatIf, name: branchName || branchPlan.name, createBranch: true, chapterId: chapters.at(-1)?.id || null, branchId: story.branchId }) });
    toast(`Separate branch “${result.branch.name}” created. The original storyline is untouched.`);
    navigate('branches');
  });

  const generateEndings = () => run('endings', async () => {
    const result = await api<{ endings: Ending[]; warning?: string; originalStoryUnchanged: boolean }>(`/novels/${story.id}/creative/endings/generate`, { method: 'POST', body: JSON.stringify({ tone, count: endingCount, branchId: story.branchId }) });
    setEndings(current => [...result.endings, ...current]);
    toast(result.warning || `${result.endings.length} ending versions preserved separately. The manuscript is unchanged.`, result.warning ? 'info' : 'success');
  });

  const selectEnding = (ending: Ending) => run(`ending-${ending.id}`, async () => {
    await api(`/novels/${story.id}/creative/endings/${ending.id}`, { method: 'PATCH', body: JSON.stringify({ selected: true, branchId: story.branchId }) });
    await loadEndings();
    toast('Ending version marked as your preference. No chapters were changed.');
  });
  const deleteEnding = (ending: Ending) => {
    if (!confirm(`Delete the ending version “${ending.title}”? Your manuscript is not affected.`)) return;
    void run(`delete-ending-${ending.id}`, async () => {
      await api(`/novels/${story.id}/creative/endings/${ending.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
      await loadEndings();
      toast('Ending version deleted.');
    });
  };

  const addClue = () => run('add-clue', async () => {
    if (!clueForm.title.trim()) return toast('Give the clue a title.', 'error');
    const result = await api<ClueResult>(`/novels/${story.id}/creative/foreshadowing`, { method: 'POST', body: JSON.stringify({ ...clueForm, plantedChapter: clueForm.plantedChapter ? Number(clueForm.plantedChapter) : null, plannedChapter: clueForm.plannedChapter ? Number(clueForm.plannedChapter) : null, branchId: story.branchId }) });
    setClues(result);
    setClueForm({ title: '', kind: 'Clue', plantedChapter: '', plannedChapter: '', description: '' });
    toast('Clue added to the tracker.');
  });
  const patchClue = (clue: Clue, body: Record<string, any>, message: string) => run(`clue-${clue.id}`, async () => {
    const result = await api<ClueResult>(`/novels/${story.id}/creative/foreshadowing/${clue.id}`, { method: 'PATCH', body: JSON.stringify({ ...body, branchId: story.branchId }) });
    setClues(result);
    toast(message);
  });
  const deleteClue = (clue: Clue) => {
    if (!confirm(`Delete the manual clue “${clue.title}”?`)) return;
    void run(`delete-clue-${clue.id}`, async () => {
      const result = await api<ClueResult>(`/novels/${story.id}/creative/foreshadowing/${clue.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
      setClues(result);
      toast('Manual clue deleted.');
    });
  };

  const simulate = () => run('simulate', async () => {
    if (!simForm.characterId || !simForm.situation.trim()) return toast('Choose a character and describe the situation.', 'error');
    const result = await api<{ simulation: Simulation; warning?: string; history: Simulation[] }>(`/novels/${story.id}/creative/simulations`, { method: 'POST', body: JSON.stringify({ ...simForm, chapterId: simForm.chapterId || null, branchId: story.branchId }) });
    setSimulation(result.simulation);
    setSimulations(result.history);
    toast(result.warning || 'Simulation complete. It is a plausible reading, not canon.', result.warning ? 'info' : 'success');
  });

  const analyzeDialogue = () => run('dialogue', async () => {
    const result = await api<DialogueAnalysis>(`/novels/${story.id}/creative/dialogue-analysis`, { method: 'POST', body: JSON.stringify({ ...dialogueForm, chapterId: dialogueForm.chapterId || null, text: dialogueForm.text.trim() || undefined, branchId: story.branchId }) });
    setDialogue(result);
    toast(`${result.summary.flagged} pattern${result.summary.flagged === 1 ? '' : 's'} flagged for review. Flags are questions, not verdicts.`);
  });

  const runCritic = () => run('critic', async () => {
    const result = await api<Critique>(`/novels/${story.id}/creative/critic`, { method: 'POST', body: JSON.stringify({ ...criticForm, chapterId: criticForm.chapterId || null, text: criticForm.text.trim() || undefined, branchId: story.branchId }) });
    setCritique(result);
    toast('Critique ready. It is explicitly subjective and cannot establish quality.');
  });

  const previewContext = () => run('context', async () => {
    const result = await api<ContextPreview>(`/novels/${story.id}/creative/context?query=${encodeURIComponent(contextQuery)}&chapterId=${encodeURIComponent(chapters.at(-1)?.id || '')}&branchId=${encodeURIComponent(story.branchId)}`);
    setContext(result);
  });
  const optimize = () => run('optimize', async () => {
    const result = await api<Optimization>(`/novels/${story.id}/creative/memory/optimize`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
    setOptimization(result);
    toast(`${result.suggestions.length} memory suggestion${result.suggestions.length === 1 ? '' : 's'}. Nothing has been changed.`);
  });
  const applySuggestion = (suggestionId: string) => run(`suggest-${suggestionId}`, async () => {
    await api(`/novels/${story.id}/creative/memory/apply`, { method: 'POST', body: JSON.stringify({ suggestionId, branchId: story.branchId }) });
    const result = await api<Optimization>(`/novels/${story.id}/creative/memory/optimize`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
    setOptimization(result);
    toast('Memory suggestion applied. The previous wording is kept in version history where relevant.');
  });
  const summarize = () => run('summarize', async () => {
    const result = await api<{ record: { id: string; title: string; text: string; chapter: number } }>(`/novels/${story.id}/creative/memory/summarize`, { method: 'POST', body: JSON.stringify({ chapterId: chapters.at(-1)?.id || null, save: false, branchId: story.branchId }) });
    setSummaries(current => [result.record, ...current]);
    toast('Extractive summary created. It is not saved as an active memory.');
  });

  const saveTask = (taskId: string) => run(`task-${taskId}`, async () => {
    const value = taskModels[taskId];
    const result = await api<{ taskConfig: Record<string, TaskConfig> }>('/ai/runtime', { method: 'PUT', body: JSON.stringify({ tasks: { [taskId]: { model: value.model || null, temperature: value.temperature === '' ? null : Number(value.temperature) } } }) });
    setTaskModels(Object.fromEntries(Object.entries(result.taskConfig).map(([id, task]) => [id, { model: task.model || '', temperature: task.temperature === null ? '' : String(task.temperature) }])));
    toast(`${result.taskConfig[taskId]?.label || 'Task'} routing saved.`);
  });

  const counts = overview?.counts || {};

  return (
    <>
      <PageHeading eyebrow="ADVANCED AI INTELLIGENCE" title="Creative intelligence"
        description="Generate, test and inspect possibilities without surrendering the story. Drafts stay drafts; analyses say what they measured."
        action={<Button icon={ShieldCheck} onClick={() => setTab('critic')}>Open AI critic</Button>} />

      <div className="intel-caveat card" role="note">
        <span className="heading-icon"><Sparkles size={18} /></span>
        <div><strong>Speculation is labelled. Canon is checked.</strong><p>{overview?.caveat || 'Drafts are speculative authoring material, not canon. Nothing is applied to the manuscript automatically.'}</p></div>
      </div>

      <div className="intel-tabs" role="tablist" aria-label="Creative intelligence tools">
        {TABS.map(item => (
          <button key={item.id} role="tab" id={`intel-tab-${item.id}`} aria-selected={tab === item.id} aria-controls={`intel-panel-${item.id}`} className={`intel-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)} title={item.hint}>
            <item.icon size={17} strokeWidth={1.7} aria-hidden="true" /><span>{item.label}</span>
          </button>
        ))}
      </div>

      <div id={`intel-panel-${tab}`} role="tabpanel" aria-labelledby={`intel-tab-${tab}`} className="intel-panel">
        {tab === 'overview' && (
          <>
            <div className="intel-stat-grid">
              {[
                ['twists', 'Twist drafts', 'twists'], ['whatIfs', 'What-if explorations', 'whatif'], ['endings', 'Ending versions', 'endings'],
                ['foreshadowing', 'Manual clues', 'clues'], ['simulations', 'Simulations', 'simulation'], ['critics', 'Critiques', 'critic'],
              ].map(([key, label, target]) => (
                <button key={key} className="card intel-stat" onClick={() => setTab(target as Tab)}>
                  <span>{label}</span><strong>{counts[key] ?? 0}</strong><small>Open tool <ChevronRight size={13} /></small>
                </button>
              ))}
            </div>
            <div className="intel-two-col">
              <section className="card">
                <div className="heading-title"><span className="heading-icon"><ShieldCheck size={18} /></span><h2>Canon guard</h2></div>
                <p className="muted small">Twists, endings and simulations are checked against secrets the selected chapter has not revealed. Provider output that leaks one is discarded rather than shown as a possibility.</p>
                {overview ? (
                  <>
                    <div className="intel-chip-row">
                      <Badge tone="blue">Chapter {overview.canon.chapter}</Badge>
                      <Badge tone="teal">{overview.canon.characters.length} characters</Badge>
                      <Badge tone="purple">{overview.canon.knownSecrets.length} known secrets</Badge>
                      <Badge tone="amber">{overview.canon.hiddenSecretCount} hidden</Badge>
                    </div>
                    <h3 className="form-section-title">Facts available to the AI</h3>
                    <ul className="intel-tight-list">
                      {overview.canon.chapters.slice(-5).map(chapter => <li key={chapter.number}>Ch. {chapter.number} · {chapter.title}</li>)}
                      {overview.canon.characters.slice(0, 6).map(character => <li key={character.id}>{character.name}{character.role ? ` — ${character.role}` : ''}</li>)}
                    </ul>
                    {overview.canon.unresolvedThreads.length > 0 && <><h3 className="form-section-title">Open threads</h3><div className="intel-chip-row">{overview.canon.unresolvedThreads.map(thread => <Badge key={thread} tone="purple">{thread}</Badge>)}</div></>}
                  </>
                ) : <p className="muted">Loading canon…</p>}
              </section>
              <section className="card">
                <div className="heading-title"><span className="heading-icon"><Brain size={18} /></span><h2>Model routing</h2></div>
                <p className="muted small">Give a careful task a steadier model and a brainstorm a freer temperature. Settings inherit your identity-level model unless you override them.</p>
                <div className="intel-chip-row"><Badge tone={providerConfigured ? 'teal' : 'amber'}>{providerConfigured ? 'AI provider connected' : 'Local story engine'}</Badge><Badge tone="neutral">9 task profiles</Badge></div>
                <ul className="intel-task-list">
                  {Object.entries(overview?.tasks || {}).slice(0, 5).map(([id, task]) => <li key={id}><span>{task.label}</span><small>{task.model || task.inheritedModel || 'server default'} · {task.temperature ?? task.inheritedTemperature}</small></li>)}
                </ul>
                <Button icon={RefreshCw} onClick={() => setTab('memory')}>Manage task models</Button>
              </section>
            </div>
          </>
        )}

        {tab === 'twists' && (
          <>
            <section className="card intel-form-card">
              <div className="heading-title"><span className="heading-icon"><Sparkles size={18} /></span><h2>Explore a twist</h2></div>
              <p className="muted small">A twist should re-read facts already on the page. These drafts are saved to this story's idea history, never inserted into chapters.</p>
              <div className="intel-form-grid">
                <Field label="Premise or constraint (optional)"><input value={twistPremise} onChange={event => setTwistPremise(event.target.value)} placeholder="e.g. The manifest is not what it seems." /></Field>
                <Field label="How many"><select value={twistCount} onChange={event => setTwistCount(Number(event.target.value))}><option value={2}>2 twists</option><option value={3}>3 twists</option><option value={4}>4 twists</option><option value={5}>5 twists</option></select></Field>
              </div>
              <Button variant="primary" icon={Wand2} loading={loading === 'twists'} onClick={generateTwists}>Generate twist drafts</Button>
            </section>
            {twists.length === 0 ? <EmptyState icon={Sparkles} title="No twist drafts in this session" description="Generate alternatives from the current turning point. Every draft will quote its canon basis and stay out of your manuscript." /> : (
              <div className="intel-card-grid">{twists.map(twist => (
                <article className="card intel-idea-card" key={twist.id}>
                  <div className="intel-card-head"><Badge tone="purple">Speculative draft</Badge><Badge tone="neutral">{twist.provider || 'local'}</Badge></div>
                  <h3>{twist.title}</h3><p>{twist.summary}</p>
                  {twist.beats?.length > 0 && <ol className="intel-beats">{twist.beats.map((beat, index) => <li key={index}>{beat}</li>)}</ol>}
                  {twist.whyItWorks && <p className="intel-why"><strong>Why it could fit:</strong> {twist.whyItWorks}</p>}
                  {(twist.canonBasis?.length || 0) > 0 && <div className="intel-chip-row">{(twist.canonBasis || []).map(basis => <Badge key={basis} tone="blue">{basis}</Badge>)}</div>}
                </article>
              ))}</div>
            )}
          </>
        )}

        {tab === 'whatif' && (
          <>
            <section className="card intel-form-card">
              <div className="heading-title"><span className="heading-icon"><GitBranch size={18} /></span><h2>What if this decision changed?</h2></div>
              <p className="muted small">This is a sandbox. Explorations are stored as notes; the branch, chapters, timeline and knowledge matrix stay exactly as they are.</p>
              <Field label="Decision or alternative scene"><textarea rows={3} value={whatIf} onChange={event => setWhatIf(event.target.value)} placeholder="e.g. Hara tells the dockworkers the truth before the crossing." /></Field>
              <div className="intel-inline-actions">
                <Field label="How many paths"><select value={whatIfCount} onChange={event => setWhatIfCount(Number(event.target.value))}><option value={2}>2 paths</option><option value={3}>3 paths</option><option value={4}>4 paths</option><option value={5}>5 paths</option></select></Field>
                <Button variant="primary" icon={Wand2} loading={loading === 'whatif'} onClick={exploreWhatIf}>Explore consequences</Button>
              </div>
            </section>
            {scenarios.length === 0 ? <EmptyState icon={GitBranch} title="No what-if paths yet" description="Describe a choice your character could make differently. You will get consequences, costs and a canon risk for each path — without any change to the original story." /> : (
              <div className="intel-card-grid">{scenarios.map(scenario => (
                <article className="card intel-idea-card" key={scenario.id}>
                  <div className="intel-card-head"><Badge tone="purple">What-if</Badge><Badge tone="neutral">{scenario.provider || 'local'}</Badge></div>
                  <h3>{scenario.label}</h3><p>{scenario.summary}</p>
                  <h4>Consequences</h4><ul className="intel-tight-list">{scenario.consequences.map((item, index) => <li key={index}>{item}</li>)}</ul>
                  {scenario.canonRisk && <p className="intel-why"><strong>Canon risk:</strong> {scenario.canonRisk}</p>}
                  <p className="muted small">{scenario.compareToCanon}</p>
                </article>
              ))}</div>
            )}
            {scenarios.length > 0 && (
              <section className="card intel-form-card">
                <div className="heading-title"><span className="heading-icon"><GitBranch size={18} /></span><h2>Turn it into a separate branch</h2></div>
                <p className="muted small">The plan is free. Creating the branch copies the current storyline at its latest chapter into a new timeline; the original branch is not switched or edited.</p>
                <div className="intel-inline-actions">
                  <Button icon={GitBranch} loading={loading === 'branch-plan'} onClick={planBranch}>Plan branching choices</Button>
                  {branchPlan && <Button variant="primary" icon={Plus} loading={loading === 'create-branch'} onClick={createBranch}>Create separate branch</Button>}
                </div>
                {branchPlan && (
                  <div className="intel-plan">
                    <Field label="New branch name"><input value={branchName} onChange={event => setBranchName(event.target.value)} /></Field>
                    <p className="muted small">{branchPlan.premise}</p>
                    <div className="intel-card-grid">{branchPlan.choices.map(choice => (
                      <article className="intel-choice" key={choice.id}><h3>{choice.label}</h3><p>{choice.summary}</p><p className="muted small">{choice.sceneBeat}</p><ul className="intel-tight-list">{choice.consequences.map((item, index) => <li key={index}>{item}</li>)}</ul><p className="intel-why"><strong>Watch:</strong> {choice.canonRisk}</p></article>
                    ))}</div>
                    <p className="muted small">{branchPlan.caveat}</p>
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {tab === 'endings' && (
          <>
            <section className="card intel-form-card">
              <div className="heading-title"><span className="heading-icon"><Flag size={18} /></span><h2>Alternate endings</h2></div>
              <p className="muted small">Endings are stored as separate versions with their own title, summary, beats and notes. Selecting one records a preference; it never overwrites a chapter.</p>
              <div className="intel-form-grid">
                <Field label="Tone"><input value={tone} onChange={event => setTone(event.target.value)} placeholder="fitting, bittersweet, hopeful, bleak…" /></Field>
                <Field label="How many"><select value={endingCount} onChange={event => setEndingCount(Number(event.target.value))}><option value={2}>2 endings</option><option value={3}>3 endings</option><option value={4}>4 endings</option></select></Field>
              </div>
              <Button variant="primary" icon={Wand2} loading={loading === 'endings'} onClick={generateEndings}>Generate ending versions</Button>
            </section>
            {endings.length === 0 ? <EmptyState icon={Flag} title="No ending versions yet" description="Generate two to four endings that grow from the current arc. They sit beside the manuscript as versions, ready to compare." /> : (
              <div className="intel-card-grid">{endings.map(ending => (
                <article className={`card intel-idea-card ${ending.selected ? 'selected' : ''}`} key={ending.id}>
                  <div className="intel-card-head"><Badge tone={ending.selected ? 'teal' : 'purple'}>{ending.selected ? 'Your selected version' : 'Alternate version'}</Badge><Badge tone="neutral">{ending.tone}</Badge></div>
                  <h3>{ending.title}</h3><p>{ending.summary}</p>
                  {ending.beats?.length > 0 && <ol className="intel-beats">{ending.beats.map((beat, index) => <li key={index}>{beat}</li>)}</ol>}
                  {ending.notes && <p className="intel-why"><strong>Your note:</strong> {ending.notes}</p>}
                  <div className="intel-inline-actions">
                    {!ending.selected && <Button icon={Check} onClick={() => selectEnding(ending)} loading={loading === `ending-${ending.id}`}>Select version</Button>}
                    <Button variant="danger" icon={Trash2} onClick={() => deleteEnding(ending)}>Delete</Button>
                  </div>
                </article>
              ))}</div>
            )}
          </>
        )}

        {tab === 'clues' && (
          <>
            {clues ? (
              <>
                <div className="intel-stat-grid compact">
                  <div className="card intel-stat"><span>Total clues</span><strong>{clues.summary.total}</strong></div>
                  <div className="card intel-stat"><span>Planted</span><strong>{clues.summary.planted}</strong></div>
                  <div className="card intel-stat"><span>Open / due</span><strong>{clues.summary.open + clues.summary.due}</strong></div>
                  <div className="card intel-stat"><span>Revealed</span><strong>{clues.summary.revealed}</strong></div>
                </div>
                <section className="card intel-form-card">
                  <div className="heading-title"><span className="heading-icon"><Plus size={18} /></span><h2>Track a clue manually</h2></div>
                  <p className="muted small">Manual clues sit beside secrets, mysteries and plot threads. Mention evidence is found in the manuscript; intent is yours to judge.</p>
                  <div className="intel-form-grid">
                    <Field label="Clue title"><input value={clueForm.title} onChange={event => setClueForm({ ...clueForm, title: event.target.value })} placeholder="e.g. The torn manifest corner" /></Field>
                    <Field label="Kind"><input value={clueForm.kind} onChange={event => setClueForm({ ...clueForm, kind: event.target.value })} placeholder="Clue, Prophecy, Document…" /></Field>
                    <Field label="Planted in chapter"><input type="number" min={1} value={clueForm.plantedChapter} onChange={event => setClueForm({ ...clueForm, plantedChapter: event.target.value })} /></Field>
                    <Field label="Planned reveal chapter"><input type="number" min={1} value={clueForm.plannedChapter} onChange={event => setClueForm({ ...clueForm, plannedChapter: event.target.value })} /></Field>
                  </div>
                  <Field label="What should the reader notice?"><textarea rows={2} value={clueForm.description} onChange={event => setClueForm({ ...clueForm, description: event.target.value })} /></Field>
                  <Button variant="primary" icon={Plus} loading={loading === 'add-clue'} onClick={addClue}>Add manual clue</Button>
                </section>
                {clues.clues.length === 0 ? <EmptyState icon={Eye} title="No clues tracked" description="Add a secret in the knowledge vault or track a manual clue here. This tracker surfaces both, plus unresolved plot threads and mysteries." /> : (
                  <div className="intel-card-grid">{clues.clues.map(clue => (
                    <article className="card intel-idea-card" key={clue.id}>
                      <div className="intel-card-head"><Badge tone={statusTone(clue.status)}>{clue.status}</Badge><Badge tone="neutral">{clue.source}</Badge>{clue.kind && <Badge tone="blue">{clue.kind}</Badge>}</div>
                      <h3>{clue.title}</h3>{clue.description && <p>{clue.description}</p>}
                      <div className="intel-chip-row">
                        {clue.plantedChapter && <Badge tone="teal">Planted ch. {clue.plantedChapter}</Badge>}
                        {clue.plannedChapter && <Badge tone="amber">Reveal planned ch. {clue.plannedChapter}</Badge>}
                        {clue.revealedChapter && <Badge tone="purple">Revealed ch. {clue.revealedChapter}</Badge>}
                      </div>
                      {clue.evidence?.length > 0 && <div className="intel-evidence"><strong>Evidence on the page</strong>{clue.evidence.slice(0, 2).map((item, index) => <blockquote key={index}>{item.excerpt || `Mentioned in chapter ${item.chapter || '?'}.`}</blockquote>)}</div>}
                      {clue.risk && <p className="intel-why"><strong>Risk:</strong> {clue.risk}</p>}
                      {clue.editable ? (
                        <div className="intel-inline-actions">
                          {clue.status !== 'revealed' && <Button icon={Check} onClick={() => patchClue(clue, { status: 'revealed', plannedChapter: clue.plannedChapter || clue.plantedChapter }, 'Clue marked as revealed.')}>Mark revealed</Button>}
                          <Button icon={Trash2} variant="danger" onClick={() => deleteClue(clue)}>Delete</Button>
                        </div>
                      ) : <p className="muted small">Derived from the {clue.source === 'secret' ? 'secret vault' : clue.source === 'thread' ? 'plot board' : 'timeline'}. Edit that source to change this clue.</p>}
                    </article>
                  ))}</div>
                )}
                <p className="muted small intel-footnote">{clues.caveat}</p>
              </>
            ) : <p className="muted">Loading clue tracker…</p>}
          </>
        )}

        {tab === 'emotion' && (
          <>
            {emotion ? (
              <>
                <section className="card intel-chart-card">
                  <div className="heading-title"><span className="heading-icon"><Activity size={18} /></span><h2>Emotional language by chapter</h2></div>
                  <p className="muted small">Valence runs from negative (−1) to positive (1); tension is a separate lexical signal. This is an estimate of emotional language, not a measurement of what a reader feels.</p>
                  {emotion.points.length > 0 ? (
                    <div className="intel-chart-wrap">
                      <svg viewBox="0 0 640 220" role="img" aria-labelledby="emotion-chart-title emotion-chart-desc" className="intel-chart">
                        <title id="emotion-chart-title">Emotional valence across chapters</title>
                        <desc id="emotion-chart-desc">{emotion.points.map(point => `Chapter ${point.chapter}, ${point.title}: valence ${point.valence}, dominant ${point.dominantEmotion}.`).join(' ')}</desc>
                        <line x1="36" y1="110" x2="620" y2="110" className="intel-chart-axis" />
                        <text x="4" y="114" className="intel-chart-label">0</text>
                        {emotion.points.map((point, index) => {
                          const x = 56 + (index * (540 / Math.max(1, emotion.points.length - 1)));
                          const y = 110 - point.valence * 78;
                          return <g key={point.chapterId}><circle cx={x} cy={y} r="5" className={point.valence >= 0 ? 'intel-dot-positive' : 'intel-dot-negative'} /><text x={x} y={y - 12} textAnchor="middle" className="intel-chart-label">{point.valence}</text><text x={x} y="205" textAnchor="middle" className="intel-chart-label">Ch. {point.chapter}</text></g>;
                        })}
                      </svg>
                    </div>
                  ) : <p className="muted">Add chapters to see an emotional trace.</p>}
                  <div className="intel-chip-row"><Badge tone="blue">{emotion.overall.chapters} chapters</Badge><Badge tone="neutral">{emotion.overall.words} words</Badge>{emotion.overall.peakTensionChapter && <Badge tone="amber">Peak tension: ch. {emotion.overall.peakTensionChapter.chapter}</Badge>}</div>
                  <div className="intel-table-wrap"><table className="intel-table"><caption className="sr-only">Chapter emotional estimates</caption><thead><tr><th scope="col">Chapter</th><th scope="col">Valence</th><th scope="col">Intensity</th><th scope="col">Tension</th><th scope="col">Dominant language</th><th scope="col">Confidence</th></tr></thead><tbody>{emotion.points.map(point => <tr key={point.chapterId}><td>{point.chapter} · {point.title}</td><td>{point.valence}</td><td>{Math.round(point.intensity * 100)}%</td><td>{Math.round(point.tension * 100)}%</td><td>{point.dominantEmotion}</td><td>{point.confidence}</td></tr>)}</tbody></table></div>
                </section>
                <section className="card">
                  <div className="heading-title"><span className="heading-icon"><Activity size={18} /></span><h2>Character state arcs</h2></div>
                  <p className="muted small">Recorded state snapshots, not inferred feelings. A flat line may mean a deliberate trait or simply that no state has been captured.</p>
                  <div className="intel-card-grid">{emotion.characters.map(character => (
                    <article className="intel-choice" key={character.characterId}><div className="intel-card-head"><Badge tone="purple">{character.label}</Badge><Badge tone="neutral">{character.points.length} snapshots</Badge></div><h3>{character.name}</h3><p className="muted small">{character.note}</p><div className="intel-mini-bars" aria-label={`${character.name} emotional stability by chapter`}>{character.points.map((point, index) => <span key={index} title={`Ch. ${point.chapter}: stability ${point.emotionalStability ?? 'not recorded'}`} style={{ height: `${Math.max(6, point.emotionalStability || 0)}%` }} />)}</div></article>
                  ))}</div>
                </section>
                <p className="muted small intel-footnote">{emotion.caveat}</p>
              </>
            ) : <p className="muted">Reading emotional signals…</p>}
          </>
        )}

        {tab === 'simulation' && (
          <>
            <section className="card intel-form-card">
              <div className="heading-title"><span className="heading-icon"><MessageCircle size={18} /></span><h2>What would they do?</h2></div>
              <p className="muted small">The simulation uses the character's recorded personality, goals, boundaries, state history, relationships and the secrets they know at this chapter. Unknown secrets stay unknown.</p>
              <div className="intel-form-grid">
                <Field label="Character"><select value={simForm.characterId} onChange={event => setSimForm({ ...simForm, characterId: event.target.value })}>{characters.map(character => <option key={character.id} value={character.id}>{character.name}{character.role ? ` — ${character.role}` : ''}</option>)}</select></Field>
                <Field label="Chapter"><select value={simForm.chapterId} onChange={event => setSimForm({ ...simForm, chapterId: event.target.value })}>{chapters.map(chapter => <option key={chapter.id} value={chapter.id}>Ch. {chapter.number} · {chapter.title}</option>)}</select></Field>
                <Field label="Mode"><select value={simForm.mode} onChange={event => setSimForm({ ...simForm, mode: event.target.value })}><option value="local">Local reading</option><option value="auto">AI if available</option><option value="ai">AI only</option></select></Field>
              </div>
              <Field label="Situation or question"><textarea rows={3} value={simForm.situation} onChange={event => setSimForm({ ...simForm, situation: event.target.value })} placeholder="The harbor master offers safe passage if Hara abandons the missing manifest. What does she do?" /></Field>
              <Button variant="primary" icon={Wand2} loading={loading === 'simulate'} onClick={simulate}>Simulate behaviour</Button>
            </section>
            {simulation && (
              <article className="card intel-idea-card">
                <div className="intel-card-head"><Badge tone="purple">{simulation.mode === 'ai' ? 'AI simulation' : 'Local simulation'}</Badge><Badge tone="neutral">Ch. {simulation.chapter}</Badge><Badge tone="blue">{simulation.characterName}</Badge></div>
                <p className="intel-prediction">{simulation.prediction}</p>
                {simulation.dialogue && <blockquote>{simulation.dialogue}</blockquote>}
                <div className="intel-two-col">
                  <div><h3 className="form-section-title">Why this reading</h3><ul className="intel-tight-list">{simulation.reasoning.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
                  <div><h3 className="form-section-title">Grounding</h3><ul className="intel-tight-list">{simulation.grounding.map(item => <li key={item.label}><strong>{item.label}:</strong> {item.value}</li>)}</ul></div>
                </div>
                {simulation.knowledge.length > 0 && <><h3 className="form-section-title">They know</h3><div className="intel-chip-row">{simulation.knowledge.map(secret => <Badge key={secret.id} tone="teal">{secret.title}</Badge>)}</div></>}
                <p className="muted small">{simulation.confidence}</p>
              </article>
            )}
            {simulations.length > 0 && <section className="card"><h3 className="form-section-title">Recent simulations</h3><ul className="intel-history-list">{simulations.slice(0, 8).map(item => <li key={item.id}><button onClick={() => setSimulation(item)}>{item.characterName}: {item.situation.slice(0, 110)}</button><small>Ch. {item.chapter} · {item.mode}</small></li>)}</ul></section>}
          </>
        )}

        {tab === 'dialogue' && (
          <>
            <section className="card intel-form-card">
              <div className="heading-title"><span className="heading-icon"><MessageCircle size={18} /></span><h2>Review dialogue</h2></div>
              <p className="muted small">Flags are heuristic questions: attribution gaps, long speeches, repeated openers, exposition and possible voice drift. None of them proves a line is wrong.</p>
              <div className="intel-form-grid">
                <Field label="Chapter"><select value={dialogueForm.chapterId} onChange={event => setDialogueForm({ ...dialogueForm, chapterId: event.target.value })}><option value="">All chapters</option>{chapters.map(chapter => <option key={chapter.id} value={chapter.id}>Ch. {chapter.number} · {chapter.title}</option>)}</select></Field>
                <Field label="AI second opinion"><label className="intel-check"><input type="checkbox" checked={dialogueForm.ai} onChange={event => setDialogueForm({ ...dialogueForm, ai: event.target.checked })} /> Add a subjective AI reflection (provider required)</label></Field>
              </div>
              <Field label="Optional excerpt (overrides the chapter)"><textarea rows={3} value={dialogueForm.text} onChange={event => setDialogueForm({ ...dialogueForm, text: event.target.value })} placeholder="Paste a scene to review without touching the manuscript." /></Field>
              <Button variant="primary" icon={Search} loading={loading === 'dialogue'} onClick={analyzeDialogue}>Analyze dialogue</Button>
            </section>
            {dialogue ? (
              <>
                <div className="intel-stat-grid compact"><div className="card intel-stat"><span>Quoted lines</span><strong>{dialogue.summary.quotes}</strong></div><div className="card intel-stat"><span>Speakers found</span><strong>{dialogue.summary.speakers}</strong></div><div className="card intel-stat"><span>Unattributed</span><strong>{dialogue.summary.unattributed}</strong></div><div className="card intel-stat"><span>Flags</span><strong>{dialogue.summary.flagged}</strong></div></div>
                {dialogue.issues.length === 0 ? <div className="card"><p>No heuristic flags in this selection. That is not the same as every voice landing — read the scene aloud for rhythm and intent.</p></div> : <div className="intel-card-grid">{dialogue.issues.map(issue => <article className="card intel-idea-card" key={issue.id}><div className="intel-card-head"><Badge tone={issue.severity === 'medium' ? 'amber' : 'neutral'}>{issue.severity} · {issue.type}</Badge><Badge tone="blue">{issue.area}</Badge></div><h3>{issue.message}</h3>{issue.evidence.map((line, index) => <blockquote key={index}>{line}</blockquote>)}<p className="intel-why"><strong>Question for you:</strong> {issue.question}</p><p className="muted small">{issue.caveat}</p></article>)}</div>}
                <section className="card"><h3 className="form-section-title">Voice fingerprints</h3><div className="intel-card-grid">{dialogue.voices.map(voice => <article className="intel-choice" key={voice.characterId || voice.name}><h3>{voice.name}</h3>{voice.styleProfile && <p className="muted small">{voice.styleProfile}</p>}<div className="intel-chip-row"><Badge tone="neutral">{voice.fingerprint.lines} lines</Badge><Badge tone="neutral">{voice.fingerprint.avgWords} avg words</Badge><Badge tone="purple">{voice.fingerprint.contractions} contractions</Badge></div>{voice.examples.map((line, index) => <blockquote key={index}>{line}</blockquote>)}</article>)}</div></section>
                {dialogue.aiReview && <section className="card intel-reflection"><Badge tone="purple">{dialogue.aiReview.label}</Badge><p>{dialogue.aiReview.text}</p></section>}
                <p className="muted small intel-footnote">{dialogue.caveat}</p>
              </>
            ) : <EmptyState icon={MessageCircle} title="No dialogue review yet" description="Choose a chapter or paste a scene. The analyzer finds quoted lines, nearby speaker names and patterns worth rereading." />}
          </>
        )}

        {tab === 'critic' && (
          <>
            <section className="card intel-form-card intel-critic-intro">
              <div className="heading-title"><span className="heading-icon"><ShieldCheck size={18} /></span><h2>AI critic — a second pair of eyes, not a judge</h2></div>
              <div className="intel-callout" role="note"><AlertTriangle size={17} /><p><strong>This is explicitly subjective.</strong> Findings combine countable text statistics with interpretive heuristics. They do not establish quality, publishability or reader response. The indicators are descriptive signals, never grades.</p></div>
              <div className="intel-form-grid">
                <Field label="Scope"><select value={criticForm.chapterId} onChange={event => setCriticForm({ ...criticForm, chapterId: event.target.value })}><option value="">Whole manuscript</option>{chapters.map(chapter => <option key={chapter.id} value={chapter.id}>Ch. {chapter.number} · {chapter.title}</option>)}</select></Field>
                <Field label="Focus"><select value={criticForm.focus} onChange={event => setCriticForm({ ...criticForm, focus: event.target.value })}><option value="all">Everything</option><option value="pacing">Pacing</option><option value="structure">Structure</option><option value="character">Character development</option><option value="dialogue">Dialogue</option><option value="narration">Narration</option><option value="readability">Readability</option><option value="originality">Originality indicators</option></select></Field>
              </div>
              <Field label="AI reflection"><label className="intel-check"><input type="checkbox" checked={criticForm.ai} onChange={event => setCriticForm({ ...criticForm, ai: event.target.checked })} /> Add a subjective AI reflection (provider required; never affects the indicators)</label></Field>
              <Button variant="primary" icon={ShieldCheck} loading={loading === 'critic'} onClick={runCritic}>Run subjective critique</Button>
            </section>
            {critique ? (
              <>
                <div className="intel-callout intel-callout-soft"><ShieldCheck size={17} /><p>{critique.framing.note}</p></div>
                <div className="intel-indicator-grid">{Object.entries(critique.indicators).map(([id, indicator]) => <article className="card intel-indicator" key={id}><div className="intel-card-head"><span>{id.replace(/_/g, ' ')}</span><strong>{indicator.value}</strong></div><div className="intel-indicator-track"><i style={{ width: `${indicator.value}%` }} /></div><p className="muted small">{indicator.meaning}</p><p className="intel-tiny">{indicator.label}. {indicator.caveat}</p></article>)}</div>
                <p><strong>{critique.summary.headline}</strong></p>
                {critique.summary.openingQuestions.length > 0 && <section className="card"><h3 className="form-section-title">Questions to carry back to the page</h3><ul className="intel-tight-list">{critique.summary.openingQuestions.map((question, index) => <li key={index}>{question}</li>)}</ul></section>}
                <div className="intel-card-grid">{critique.findings.map(finding => <article className="card intel-idea-card" key={finding.id}><div className="intel-card-head"><Badge tone="blue">{finding.area}</Badge><Badge tone="neutral">{finding.basis}</Badge><Badge tone={finding.confidence === 'low' ? 'amber' : 'purple'}>{finding.confidence} confidence</Badge></div><h3>{finding.observation}</h3><p className="intel-evidence-text">{finding.evidence}</p><p className="intel-why"><strong>Question:</strong> {finding.question}</p></article>)}</div>
                <section className="card intel-metrics"><h3 className="form-section-title">What was counted</h3><div className="intel-chip-row"><Badge tone="neutral">{critique.metrics.words} words</Badge><Badge tone="neutral">{critique.metrics.sentences} sentences</Badge><Badge tone="neutral">{critique.metrics.avgSentenceWords} avg words/sentence</Badge><Badge tone="neutral">{Math.round(critique.metrics.dialogueShare * 100)}% dialogue</Badge><Badge tone="neutral">Flesch {critique.metrics.readability.fleschReadingEase}</Badge></div><p className="muted small">{critique.metrics.readability.interpretation}</p></section>
                {critique.aiReflection && <section className="card intel-reflection"><Badge tone="purple">{critique.aiReflection.label}</Badge><p>{critique.aiReflection.text}</p></section>}
                <p className="muted small intel-footnote">{critique.framing.disclaimer}</p>
              </>
            ) : <EmptyState icon={ShieldCheck} title="No critique yet" description="Run the critic to get structured observations with explicit bases, confidence and questions — not a score or a verdict." />}
          </>
        )}

        {tab === 'memory' && (
          <>
            <section className="card intel-form-card">
              <div className="heading-title"><span className="heading-icon"><Search size={18} /></span><h2>What will the AI use?</h2></div>
              <p className="muted small">Preview the exact retrieved context for this chapter: weighted lexical and semantic similarity, kind bias, chapter proximity and pinned memories. Hidden secrets are excluded by default.</p>
              <div className="intel-inline-actions">
                <Field label="Query"><input value={contextQuery} onChange={event => setContextQuery(event.target.value)} placeholder="e.g. missing manifest" /></Field>
                <Button icon={Search} loading={loading === 'context'} onClick={previewContext}>Preview context</Button>
              </div>
              {context && <div className="intel-context"><div className="intel-card-head"><Badge tone="blue">Chapter {context.chapter}</Badge><Badge tone="neutral">{context.items.length} selected items</Badge></div><ul className="intel-tight-list">{context.items.map(item => <li key={item.id}><strong>{item.title}</strong> <span className="muted small">({item.kind}, score {item.score})</span> — {item.reason}</li>)}</ul><details><summary>Prompt lines</summary><pre>{context.promptLines}</pre></details><p className="muted small">{context.note}</p></div>}
            </section>
            <div className="intel-two-col">
              <section className="card">
                <div className="heading-title"><span className="heading-icon"><RefreshCw size={18} /></span><h2>Memory housekeeping</h2></div>
                <p className="muted small">Find near-duplicate memories, orphaned chapter links, undecided suggestions and recurring names. Nothing changes until you apply a specific suggestion.</p>
                <div className="intel-inline-actions"><Button icon={RefreshCw} loading={loading === 'optimize'} onClick={optimize}>Find suggestions</Button><Button icon={Sparkles} loading={loading === 'summarize'} onClick={summarize}>Summarise latest chapter</Button></div>
                {optimization && <><div className="intel-chip-row"><Badge tone="neutral">{optimization.stats.total} memories</Badge><Badge tone="teal">{optimization.stats.active} active</Badge><Badge tone="amber">{optimization.stats.duplicates} duplicate pairs</Badge><Badge tone="purple">{optimization.stats.candidates} names worth reviewing</Badge></div><div className="intel-suggestion-list">{optimization.suggestions.length === 0 ? <p className="muted small">No suggestions. Your memory store is tidy enough for now.</p> : optimization.suggestions.map(suggestion => <article key={suggestion.id}><div className="intel-card-head"><Badge tone={suggestion.type === 'merge' ? 'amber' : suggestion.type === 'new' ? 'purple' : 'blue'}>{suggestion.type}</Badge><Badge tone="neutral">{suggestion.confidence} confidence</Badge></div><h3>{suggestion.title}</h3><p className="muted small">{suggestion.reason}</p><Button icon={Check} loading={loading === `suggest-${suggestion.id}`} onClick={() => applySuggestion(suggestion.id)}>Apply this suggestion</Button></article>)}</div><p className="muted small">{optimization.caveat}</p></>}
                {summaries.length > 0 && <><h3 className="form-section-title">Summaries this session</h3><ul className="intel-tight-list">{summaries.map(summary => <li key={summary.id}><strong>{summary.title}</strong> — {summary.text}</li>)}</ul></>}
              </section>
              <section className="card">
                <div className="heading-title"><span className="heading-icon"><Brain size={18} /></span><h2>Model per task</h2></div>
                <p className="muted small">Leave a model blank to inherit your main model. Temperature follows the same inheritance; each task has a sensible default.</p>
                {!providerConfigured && <div className="intel-callout intel-callout-soft"><AlertTriangle size={17} /><p>No provider is configured. These preferences are saved and will be used when one is connected; local drafts work now.</p></div>}
                <datalist id="intel-models">{models.map(model => <option key={model} value={model} />)}</datalist>
                <div className="intel-task-settings">{Object.entries(overview?.tasks || {}).map(([id, task]) => {
                  const value = taskModels[id] || { model: '', temperature: '' };
                  return <div className="intel-task-setting" key={id}><div><strong>{task.label}</strong><small>{task.description}</small></div><input aria-label={`${task.label} model`} list="intel-models" value={value.model} placeholder={task.inheritedModel || 'Server default'} onChange={event => setTaskModels(current => ({ ...current, [id]: { ...value, model: event.target.value } }))} /><input aria-label={`${task.label} temperature`} type="number" min={0} max={1.5} step={0.05} value={value.temperature} placeholder={String(task.inheritedTemperature ?? 0.75)} onChange={event => setTaskModels(current => ({ ...current, [id]: { ...value, temperature: event.target.value } }))} /><Button loading={loading === `task-${id}`} onClick={() => saveTask(id)}>Save</Button></div>;
                })}</div>
              </section>
            </div>
          </>
        )}
      </div>
    </>
  );
}
