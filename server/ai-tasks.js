/*
 * Per-task model routing.
 *
 * A single provider/model is a blunt instrument: a continuity critic benefits
 * from a different temperature than a twist brainstorm. Settings live beside
 * the existing per-identity runtime config and fall back to it, so older
 * clients and existing installations keep working unchanged.
 */
export const AI_TASKS = [
  { id: 'drafting', label: 'Drafting & rewriting', description: 'Prose generation, expansions and continuations.', temperature: 0.75 },
  { id: 'twists', label: 'Plot twists', description: 'Alternative plot developments and reversals.', temperature: 0.9 },
  { id: 'what-if', label: 'What-if scenarios', description: 'Consequence exploration without changing the story.', temperature: 0.9 },
  { id: 'endings', label: 'Alternate endings', description: 'Ending variants preserved as separate versions.', temperature: 0.85 },
  { id: 'dialogue', label: 'Dialogue review', description: 'Voice consistency and dialogue analysis.', temperature: 0.35 },
  { id: 'critic', label: 'AI critic', description: 'Structured critique and reflective questions.', temperature: 0.2 },
  { id: 'simulation', label: 'Character simulation', description: 'Behaviour predictions grounded in character records.', temperature: 0.6 },
  { id: 'memory', label: 'Memory & summaries', description: 'Retrieval summaries and memory housekeeping.', temperature: 0.2 },
  { id: 'branching', label: 'Story branching', description: 'Branch plans and alternate scene choices.', temperature: 0.8 },
];

export const TASK_IDS = AI_TASKS.map(task => task.id);
const TASK_BY_ID = new Map(AI_TASKS.map(task => [task.id, task]));

const ACCOUNTS_MODE = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
export const aiIdentity = req => req.inkverseAuth?.user?.id || (ACCOUNTS_MODE() ? null : 'local');

export function runtimeSettings(store, req) {
  const identity = aiIdentity(req);
  if (!identity) return null;
  store.data.aiSettings ||= {};
  return store.data.aiSettings[identity] || {};
}

const validModel = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 120;

/**
 * Resolve the settings a task should use. Explicit request overrides win, then
 * the task's saved model, then the identity-level model. Temperature follows
 * the same order and finally the task's sensible default.
 */
export function resolveTaskConfig(store, req, taskId, overrides = {}) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) return { task: taskId, model: '', temperature: 0.75, source: 'unknown-task' };
  const settings = runtimeSettings(store, req) || {};
  const savedTask = settings.tasks && typeof settings.tasks === 'object' ? settings.tasks[taskId] || {} : {};
  const overrideModel = overrides.model !== undefined && overrides.model !== null && overrides.model !== '' ? String(overrides.model).trim() : '';
  const taskModel = validModel(savedTask.model) ? savedTask.model.trim() : '';
  const baseModel = validModel(settings.model) ? settings.model.trim() : '';
  const overrideTemperature = overrides.temperature !== undefined && Number.isFinite(Number(overrides.temperature)) ? Number(overrides.temperature) : null;
  const taskTemperature = Number.isFinite(Number(savedTask.temperature)) ? Number(savedTask.temperature) : null;
  const baseTemperature = Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : null;
  return {
    task: taskId,
    label: task.label,
    model: overrideModel || taskModel || baseModel || '',
    temperature: clampTemperature(overrideTemperature ?? taskTemperature ?? baseTemperature ?? task.temperature),
    source: overrideModel || overrideTemperature !== null ? 'request' : taskModel || taskTemperature !== null ? 'task' : 'identity',
  };
}

export const clampTemperature = value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(Math.max(0, Math.min(1.5, number)) * 100) / 100 : null;
};

export function publicTaskConfig(settings = {}) {
  const tasks = settings.tasks && typeof settings.tasks === 'object' ? settings.tasks : {};
  return Object.fromEntries(AI_TASKS.map(task => {
    const entry = tasks[task.id] || {};
    return [task.id, {
      model: validModel(entry.model) ? entry.model.trim() : '',
      temperature: Number.isFinite(Number(entry.temperature)) ? clampTemperature(entry.temperature) : null,
      inheritedModel: validModel(settings.model) ? settings.model.trim() : '',
      inheritedTemperature: Number.isFinite(Number(settings.temperature)) ? clampTemperature(settings.temperature) : 0.75,
      defaultTemperature: task.temperature,
      label: task.label,
      description: task.description,
    }];
  }));
}

/**
 * Validate and merge a partial per-task update. Unknown task ids and invalid
 * values are rejected instead of silently stored — a broken model name should
 * surface in the settings UI, not at the next generation.
 */
export function mergeTaskConfig(current = {}, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('Tasks must be an object keyed by task id.'), { status: 400, expose: true });
  const merged = { ...(current && typeof current === 'object' ? current : {}) };
  for (const [taskId, value] of Object.entries(input)) {
    if (!TASK_BY_ID.has(taskId)) throw Object.assign(new Error(`Unknown AI task “${taskId}”.`), { status: 400, expose: true });
    if (value === null) { delete merged[taskId]; continue; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('Each task setting must be an object.'), { status: 400, expose: true });
    const entry = { ...(merged[taskId] || {}) };
    if (value.model !== undefined) {
      if (value.model === null || value.model === '') delete entry.model;
      else if (validModel(value.model)) entry.model = value.model.trim();
      else throw Object.assign(new Error('Choose a model name from the provider list (or clear it to inherit).'), { status: 400, expose: true });
    }
    if (value.temperature !== undefined) {
      if (value.temperature === null || value.temperature === '') delete entry.temperature;
      else {
        const temperature = Number(value.temperature);
        if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1.5) throw Object.assign(new Error('Task temperature must be between 0 and 1.5.'), { status: 400, expose: true });
        entry.temperature = clampTemperature(temperature);
      }
    }
    if (Object.keys(entry).length) merged[taskId] = entry;
    else delete merged[taskId];
  }
  return merged;
}
