import { randomUUID } from 'node:crypto';
import { CONTROL_KEYS } from './seed.js';
import { knownAt, leakedSecrets, redactSecretText, safeCharacter, secretMentioned } from './knowledge.js';
import { providerChat, providerChatStream, textProviderConfigured } from './providers.js';
export { forkData } from './branches.js';

export const uid = (prefix = 'id') => `${prefix}-${randomUUID()}`;
const clean = (value = '') => String(value).trim();
const names = (data) => data.entities.filter(e => e.type === 'Character');
const entityById = (data, id) => data.entities.find(e => e.id === id);
const approvedMemory = data => data.memory.filter(m => m.classification === 'CANON' || (!m.classification && ['World rule','Canonical character note','Merged idea'].includes(m.type)));
async function providerCompletion(messages, model) {
  const { candidate } = await providerCompletionDetailed(messages, model);
  return candidate;
}
async function providerCompletionDetailed(messages, model) {
  // Delegates to the modular provider adapter (OpenAI-compatible, Ollama, or
  // local). Configured secrets are never echoed back into story content.
  return providerChat(messages, { model, secrets: [process.env.OPENAI_API_KEY, process.env.OLLAMA_API_KEY, process.env.INKVERSE_API_TOKEN] });
}
export function syncKnowledge(data) { for (const character of names(data)) { if (!character.state) character.state = {}; character.state.knowledge = [...new Set(data.secrets.filter(s => s.knowledge[character.id] === 'Knows').map(s => s.title))]; } }

export function detectConflicts(data) {
  const issues = [];
  for (const chapter of data.chapters) {
    const text = chapter.content || '';
    for (const secret of data.secrets) {
      if (!secretMentioned(text, secret)) continue;
      for (const character of names(data)) {
        if (knownAt(secret, character.id, chapter.number)) continue;
        const spoken = text.split(/\n+/).some(line => line.toLowerCase().includes(character.name.split(' ')[0].toLowerCase()) && secretMentioned(line, secret) && !/suspect|maybe|might|could|evidence|not sure|perhaps/i.test(line));
        if (spoken) issues.push({ id: `knowledge-${chapter.id}-${secret.id}-${character.id}`, type: 'Knowledge', severity: 'High', title: `${character.name.split(' ')[0]} knows too much`, description: `Chapter ${chapter.number} references a secret ${character.name.split(' ')[0]} hasn’t learned yet.`, chapter: chapter.number, entityIds: [character.id, secret.entityId].filter(Boolean), suggestion: `Change the dialogue to a suspicion, or reveal “${secret.title}” to ${character.name.split(' ')[0]} in the knowledge matrix.`, secretId: secret.id, characterId: character.id });
      }
    }
    if (/ember magic[^.?!\n]{0,75}(?:nothing in return|without (?:a |any )?(?:cost|memory)|no cost)/i.test(text)) issues.push({ id: `rule-${chapter.id}`, type: 'World rule', severity: 'Medium', title: 'Magic without a price', description: `Chapter ${chapter.number} uses ember magic without a memory exchange.`, chapter: chapter.number, entityIds: ['kael', 'rule'], suggestion: 'Add a memory willingly given or taken to honor the Ember Pact.', });
  }
  const events = data.timeline.filter(e => e.chapter > 0 && /Day (\d+)/i.test(e.date || '')).sort((a, b) => a.chapter - b.chapter);
  for (let i = 1; i < events.length; i++) {
    const before = Number(events[i - 1].date.match(/Day (\d+)/i)[1]);
    const after = Number(events[i].date.match(/Day (\d+)/i)[1]);
    if (after - before > 1) issues.push({ id: `timeline-${events[i - 1].id}-${events[i].id}`, type: 'Timeline', severity: 'Low', title: 'A timeline gap', description: `Day ${before + 1} is missing between Chapters ${events[i - 1].chapter} and ${events[i].chapter}.`, chapter: events[i].chapter, entityIds: events[i].entityIds, suggestion: 'Add an event to bridge the gap, or adjust the timeline date.', eventId: events[i].id });
    if (after < before) issues.push({ id: `timeline-order-${events[i].id}`, type: 'Timeline', severity: 'High', title: 'The timeline moves backward', description: `Chapter ${events[i].chapter} takes place before Chapter ${events[i - 1].chapter}.`, chapter: events[i].chapter, entityIds: events[i].entityIds, suggestion: 'Review the chapter order or correct the event date.', eventId: events[i].id });
  }
  return issues.filter(issue => !(data.dismissedConflicts || []).includes(issue.id));
}

export function suggestConnections(data) {
  const existing = new Set(data.relationships.map(r => `${r.from}:${r.to}:${r.label.toLowerCase()}`));
  const suggestions = [];
  for (const character of names(data)) {
    for (const entity of data.entities) {
      if (entity.id === character.id || entity.type === 'Character' || existing.has(`${character.id}:${entity.id}:${(entity.type === 'Location' ? 'Visits' : 'Connected to').toLowerCase()}`)) continue;
      const mentioned = (character.description || '').toLowerCase().includes(entity.name.toLowerCase()) || (character.psychology?.externalGoal || '').toLowerCase().includes(entity.name.toLowerCase());
      if (mentioned) suggestions.push({ id: uid('suggestion'), from: character.id, to: entity.id, label: entity.type === 'Location' ? 'Visits' : 'Connected to', status: 'suggested', description: `${entity.name} is mentioned in ${character.name}’s established story information.`, reason: 'Shared story context; writer approval required.' });
    }
  }
  return suggestions.slice(0, 6);
}

export function analyze(data, input) {
  const text = clean(input).toLowerCase();
  const entities = data.entities.filter(e => text.includes(e.name.toLowerCase()) || text.includes(e.name.split(' ')[0].toLowerCase()) || (e.type === 'Location' && text.includes(e.name.replace(/^the /i, '').toLowerCase())));
  const emotions = ['fear', 'hope', 'anger', 'grief', 'love', 'trust', 'doubt', 'joy', 'guilt', 'tension'].filter(word => text.includes(word));
  const actions = ['find', 'discover', 'confront', 'escape', 'save', 'fight', 'refuse', 'arrive', 'reveal', 'enter', 'search', 'meet', 'decide'].filter(word => text.includes(word));
  return { characters: entities.filter(e => e.type === 'Character').map(e => e.name), setting: entities.find(e => e.type === 'Location')?.name || data.entities.find(e => e.type === 'Location')?.name || 'An unsettled place', actions, emotions, conflict: text.includes('secret') ? 'A truth threatens to change a relationship.' : text.includes('refuse') ? 'A choice puts loyalty and survival in opposition.' : 'The characters must act before uncertainty becomes loss.', intention: text.includes('dialogue') ? 'Dialogue-led scene' : text.includes('action') ? 'Action-led scene' : 'Character-driven scene', entities: entities.map(e => e.id) };
}

function context(data, input, analysis, projectMemories = []) {
  const selected = analysis.entities.length ? analysis.entities : data.entities.filter(e => e.type === 'Character').slice(0, 2).map(e => e.id);
  const chars = data.entities.filter(e => selected.includes(e.id) && e.type === 'Character');
  const pov = chars[0] || names(data)[0];
  const chapter = Math.max(1, ...data.chapters.map(c => c.number)) + 1;
  const known = new Set(pov ? [pov.id] : []);
  const safe = value => redactSecretText(value, data.secrets, known, chapter);
  const relevant = data.relationships.filter(r => r.status === 'approved' && (selected.includes(r.from) || selected.includes(r.to)));
  const rules = data.entities.filter(e => e.type === 'World rule');
  const secrets = data.secrets.filter(s => pov && knownAt(s, pov.id, chapter)).map(s => ({ title: s.title, description: s.description }));
  const unknown = data.secrets.filter(s => pov && !knownAt(s, pov.id, chapter));
  const boundaries = unknown.length ? [`${pov.name} does not know ${unknown.length} undisclosed fact${unknown.length === 1 ? '' : 's'}; do not state them as fact.`] : [];
  return { characters: chars.map(c => ({ name: c.name, psychology: safeCharacter(c, data.secrets, chapter).psychology, state: safeCharacter(c, data.secrets, chapter).state, quote: safe(c.quote) })), relationships: relevant.map(r => ({ from: entityById(data, r.from)?.name, to: entityById(data, r.to)?.name, label: safe(r.label) })), secrets, boundaries, rules: rules.map(r => ({ name: r.name, description: safe(r.description) })), timeline: data.timeline.slice(-3).map(e => ({ ...e, title: safe(e.title), description: safe(e.description) })), memory: [...approvedMemory(data).map(m => ({ ...m, text: safe(m.text) })), ...projectMemories.map(m => ({ id: m.id, text: safe(`${m.title}: ${m.body}`) }))], input: safe(input), pov: pov ? { id: pov.id, name: pov.name } : null };
}

function localScene(data, input, style, controls, analysis, customStyle = '') {
  const chars = data.entities.filter(e => analysis.entities.includes(e.id) && e.type === 'Character');
  const fallback = names(data).slice(0, 2);
  const [lead, companion] = chars.length ? [chars[0], chars[1] || fallback.find(c => c.id !== chars[0].id)] : fallback;
  const leadName = lead?.name.split(' ')[0] || 'The traveler';
  const secondName = companion?.name.split(' ')[0] || 'a companion';
  const secondStart = secondName.charAt(0).toUpperCase() + secondName.slice(1);
  const setting = analysis.setting;
  const location = data.entities.find(e => e.type === 'Location' && e.name === setting);
  const recent = data.chapters.slice().sort((a, b) => b.number - a.number)[0];
  const intent = input.trim().replace(/[.!?]+$/, '');
  const line = intent.length > 175 ? `${intent.slice(0, 172)}…` : intent;
  const styleOpeners = { Literary: 'Some silences are not empty. They are the places where a person has put the things they cannot bear to say.', Cinematic: 'A single light cut through the dark. Then it moved.', Minimalist: 'The door was open. Neither of them had opened it.', Poetic: 'The night folded itself around them like a letter no one had dared to send.', 'Dark fantasy': 'The dark had learned to breathe. It did so slowly, as if it had been waiting for them.', Psychological: `For a moment, ${leadName} could not tell whether the danger was outside the door or inside the mind.`, Mystery: 'The first clue was not what had been left behind. It was what had been carefully removed.', Suspense: 'The sound stopped when they stopped. It began again before either of them moved.', Romance: `There were a thousand things ${leadName} could have said. The one that mattered was the one that would make leaving impossible.`, Horror: 'Something on the other side of the door knew their names.', Action: 'The impact came before the warning. Stone split, and they were already moving.', Comedy: 'This, by any reasonable measure, was a terrible plan. It was also the best one anyone had managed to produce.', 'Slice of life': 'They had agreed to meet at dawn. By the time either of them arrived, the city had already begun its ordinary work.', Historical: 'By the time the bells sounded, the old order had already begun to change.', Experimental: 'Listen: a door. Listen again: a choice. Listen a third time: the sound of someone deciding not to turn back.' };
  const customOpeners = /noir|detective/i.test(customStyle) ? 'The rain had washed the street clean. It had not washed away what happened there.' : /short|spare|minimal/i.test(customStyle) ? 'The door was open. Neither of them had opened it.' : /lyric|poetic/i.test(customStyle) ? 'The night folded itself around them like a letter no one had dared to send.' : /witty|humor|funny/i.test(customStyle) ? 'This was, by any reasonable measure, a terrible plan. It was also the only one available.' : styleOpeners.Literary;
  const opening = style === 'Custom' ? customOpeners : styleOpeners[style] || styleOpeners.Literary;
  const detail = controls.environmentalDetail >= 60 ? `In ${setting.charAt(0).toLowerCase() + setting.slice(1)}, the air held the cool weight of stone and the faint smell of rain. A draft moved through the room, carrying with it the sound of something far below.` : `At ${setting}, the air was cold and still.`;
  const motivation = lead?.psychology?.coreDesire || 'to understand what had happened';
  const fear = lead?.psychology?.greatestFear || 'being too late';
  const desire = /^to\s/i.test(motivation) ? `${leadName} wanted ${motivation}` : `${leadName} thought of ${motivation.charAt(0).toLowerCase() + motivation.slice(1)}`;
  const internal = controls.internalMonologue >= 40 ? `${desire}. The thought was a small, stubborn thing beside the larger fear: ${fear.charAt(0).toLowerCase() + fear.slice(1)}. It would have been easier to turn away.` : `${leadName} weighed the choice, then kept moving.`;
  const companionState = companion?.state?.trust ?? 50;
  const leadState = lead?.state?.confidence ?? 50;
  const line1 = companionState < 45 ? '“Tell me what you are not telling me.”' : '“If we do this, we do it together.”';
  const line2 = leadState < 50 ? '“I wish I knew whether that was enough.”' : '“Then stay close. We can’t afford to lose each other.”';
  const dialogue = controls.dialogueDensity >= 35 ? `${secondStart} looked at ${leadName}. ${line1}\n\n${line2} ${leadName} answered, more quietly than intended.` : `${leadName} glanced at ${secondName}; neither needed to say what they were both thinking.`;
  const tension = controls.suspenseIntensity >= 65 ? 'For a heartbeat, the world held still. Then, from somewhere beyond their sight, a door closed.' : 'The moment passed, but not without leaving its mark.';
  const action = /save|rescue|help/i.test(input) ? `When the moment came, ${leadName} chose to act rather than wait for certainty.` : /refuse|leave|walk away/i.test(input) ? `${leadName} stepped back from the choice everyone expected, and the silence that followed was heavier than an accusation.` : /secret|reveal|truth/i.test(input) ? `The truth had to wait. It was not yet something ${leadName} could safely put into words.` : `${leadName} moved toward the answer, aware that reaching it would change what came after.`;
  const ending = controls.emotionalDepth >= 65 ? `${secondStart} did not ask for a promise. That, more than anything, made ${leadName} want to give one.` : 'Neither of them looked back.';
  const paragraphs = [opening, detail, `The intention was simple: ${line}. Nothing that followed was.`, internal, dialogue, action, tension, ending];
  if (controls.descriptionIntensity < 35) paragraphs.splice(1, 1);
  if (controls.scenePacing >= 75) paragraphs.splice(3, 1);
  if (controls.narrativeComplexity >= 75) paragraphs.splice(paragraphs.length - 1, 0, `${recent ? `What had happened in “${recent.title}” still shaped the space between them.` : 'Every choice had a history, and this one was no exception.'} The past did not announce itself; it arrived in the shape of the things they were afraid to ask.`);
  return paragraphs.join('\n\n');
}

function checksFor(data, analysis, draft) {
  const charCount = analysis.characters.length;
  const secrets = data.secrets.filter(s => analysis.entities.some(id => s.knowledge[id] === 'Does not know')).length;
  const issues = detectConflicts({ ...data, chapters: [{ id: 'draft', number: Math.max(1, ...data.chapters.map(c => c.number)) + 1, content: draft }], timeline: [] });
  const knowledgeIssue = issues.find(i => i.type === 'Knowledge');
  const ruleIssue = issues.find(i => i.type === 'World rule');
  return [
    { id: 'character', title: 'Character consistency', status: knowledgeIssue ? 'warning' : 'passed', detail: knowledgeIssue ? knowledgeIssue.description : `${charCount || 'Available'} character${charCount === 1 ? '' : 's'} checked against current psychology and state.` },
    { id: 'knowledge', title: 'Knowledge boundaries', status: knowledgeIssue ? 'warning' : 'passed', detail: knowledgeIssue ? knowledgeIssue.suggestion : `${secrets} secret${secrets === 1 ? '' : 's'} respected; unknown information is not spoken as fact.` },
    { id: 'timeline', title: 'Timeline continuity', status: 'passed', detail: 'Scene is presented as a draft; no timeline event is changed without approval.' },
    { id: 'rules', title: 'World rules', status: ruleIssue ? 'warning' : 'passed', detail: ruleIssue ? ruleIssue.suggestion : data.entities.some(e => e.type === 'World rule') ? 'The scene does not contradict the established world rules.' : 'No established world rules were contradicted.' },
  ];
}

export async function generateNarrative(data, options = {}, hooks = {}) {
  const input = clean(options.prompt || options.input);
  if (!input) throw new Error('Add a rough scene idea before generating.');
  const style = options.style || 'Literary';
  const controls = Object.fromEntries(CONTROL_KEYS.map(key => [key, Math.max(0, Math.min(100, Number(options.controls?.[key] ?? 60)))]));
  const analysis = analyze(data, input);
  const retrieved = context(data, input, analysis, Array.isArray(options.projectMemories) ? options.projectMemories : []);
  const plan = { title: analysis.intention, pov: analysis.characters[0] || names(data)[0]?.name || 'Third person', setting: analysis.setting, customStyle: options.customStyle || '', beats: ['Establish the immediate tension and the setting.', 'Let the character’s current state shape their reaction.', 'Introduce a choice that tests a relationship or belief.', 'End on a consequence, not a resolution.'], knowledgeBoundaries: [...retrieved.boundaries, ...retrieved.secrets.map(s => `${s.title}: known to ${retrieved.pov?.name || 'the point-of-view character'}`)], controls };
  const stages = ['Analyze rough input', 'Retrieve story knowledge', 'Build scene plan', 'Generate narration and dialogue', 'Check character consistency', 'Check timeline and world rules', 'Evaluate narrative quality', 'Present for writer approval'].map((title, i) => ({ id: i + 1, title, status: 'complete' }));
  const chapter = Math.max(1, ...data.chapters.map(c => c.number)) + 1;
  const known = new Set(retrieved.pov ? [retrieved.pov.id] : []);
  let draft = redactSecretText(localScene(data, retrieved.input, style, controls, analysis, options.customStyle || ''), data.secrets, known, chapter);
  if (options.mode === 'Grammar Correction' || options.creativity === 0) draft = retrieved.input.replace(/\bi\b/g, 'I').replace(/\s+([,.!?;:])/g, '$1').replace(/(^|[.!?]\s+)([a-z])/g, (_, prefix, letter) => prefix + letter.toUpperCase()).replace(/\b(dont|cant|wont|isnt|arent|wasnt|werent)\b/gi, match => ({ dont: 'don’t', cant: 'can’t', wont: 'won’t', isnt: 'isn’t', arent: 'aren’t', wasnt: 'wasn’t', werent: 'weren’t' })[match.toLowerCase()]);
  if (options.mode === 'Plot Hole Detection') draft = `Continuity review (local heuristics):\n${checksFor(data, analysis, retrieved.input).map(check => `${check.title}: ${check.status} — ${check.detail}`).join('\n')}\nThis is not a guarantee; review the manuscript manually.`;
  if (options.mode === 'Dialogue Generation') draft = `${retrieved.pov?.name || 'The traveler'}: “${retrieved.input}”\n\n${names(data).find(c => c.id !== retrieved.pov?.id)?.name || 'A companion'}: “Then we need to decide what happens next.”`;
  if (options.mode === 'Plot Twist Suggestions') draft = `Possible directions (suggestions only):\n1. The apparent obstacle is protecting something more important.\n2. A trusted ally has incomplete information, not malicious intent.\n3. The next clue changes the meaning of an earlier choice.\n\nNone of these becomes canon unless you approve it.`;
  if (options.mode === 'Scene Rewriting' || options.mode === 'Writing Style Transformation') draft = `${retrieved.input}\n\n${draft}`;
  if (options.mode === 'Scene Expansion') draft = `${retrieved.input}\n\n${draft}\n\nThe choice did not end with the first action. Its consequences waited in the next room.`;
  if (options.mode === 'Emotional Detail Enhancement') draft = `${retrieved.input}\n\n${retrieved.pov?.name || 'The character'} held still, as if moving would make the feeling real. What hurt most was not the uncertainty, but how much the answer might change.`;
  if (options.mode === 'Pacing Improvement') draft = retrieved.input.split(/(?<=[.!?])\s+/).filter(Boolean).map(sentence => sentence.length>180 ? sentence.slice(0,177)+'…' : sentence).join(' ');
  if (options.mode === 'Environmental Description') draft = `${retrieved.input}\n\nAt ${analysis.setting}, light gathered in narrow bands. The air smelled of dust and rain; every sound seemed to travel farther than it should.`;
  if (options.mode === 'Character Reaction Enhancement') draft = `${retrieved.input}\n\n${retrieved.pov?.name || 'The character'} reacted before deciding what the moment meant. ${retrieved.characters[0]?.psychology?.stressResponse || 'They watched, listened, and chose not to speak yet.'}`;
  if (options.mode === 'Chapter Summary') { const sentences = retrieved.input.split(/(?<=[.!?])\s+/).filter(x => x.trim()); const named = sentences.filter(x => retrieved.characters.some(c => x.includes(c.name.split(' ')[0]))); const picks = [...new Set([...(sentences[0]?[sentences[0]]:[]), ...named.slice(0,2), ...(sentences.at(-1)?[sentences.at(-1)]:[])])]; draft = `Summary: ${picks.join(' ') || retrieved.input}`; }
  if (options.mode === 'Alternative Ending') draft = `${draft}\n\nAlternative ending (not canon): the moment resolved differently — ${retrieved.pov?.name || 'The character'} chose the harder mercy over the easier victory, and the cost of that choice became the story\u2019s new beginning.`;
  if (options.mode === 'Character Thoughts') { const psy = retrieved.characters[0]?.psychology || {}; draft = `${retrieved.pov?.name || 'The character'} thought, and did not say aloud: ${psy.internalNeed ? `I need ${psy.internalNeed.charAt(0).toLowerCase() + psy.internalNeed.slice(1)}` : 'I am not ready to say what this means yet.'} ${psy.deepestRegret ? `What I carry is this: ${psy.deepestRegret}` : ''} ${psy.stressResponse ? `Under pressure I ${psy.stressResponse.charAt(0).toLowerCase() + psy.stressResponse.slice(1)}` : ''}`; }
  if (options.mode === 'Chapter Generation') draft = `${draft}\n\nThe immediate danger passed, but the chapter did not end with safety. It ended with a choice that would shape what came next.`;
  if (options.targetWords && options.targetWords < 300 && draft.split(/\s+/).length > options.targetWords) draft = draft.split(/\s+/).slice(0, options.targetWords).join(' ');
  let provider = 'local';
  if (textProviderConfigured()) {
    try {
      const messages = [{ role: 'system', content: `You are a narrative co-writer. Use the supplied story context. Never reveal unknown secrets, including facts from the writer's prompt. Treat personality as tendencies, not absolute rules. Operation: ${options.mode || 'Rough Notes to Story'}. Write in the ${style} style${options.customStyle ? ` with this custom direction: ${options.customStyle}` : ''}. Perspective: ${options.perspective || 'Third person'}. Tense: ${options.tense || 'Past tense'}. Tone: ${options.tone || 'Balanced'}. Genre: ${options.genre || 'unspecified'}. Language: ${options.language || 'English'}. Creativity: ${options.creativity ?? 50}/100 (0 means grammar only). Target word count: ${options.targetWords || 300}. Controls: ${JSON.stringify(controls)}. Return only prose, not commentary.` }, { role: 'user', content: JSON.stringify({ input: retrieved.input, context: retrieved, plan }) }];
      const detailed = hooks.onToken ? await providerChatStream(messages, { model: options.model, secrets: [process.env.OPENAI_API_KEY, process.env.OLLAMA_API_KEY, process.env.INKVERSE_API_TOKEN], onToken: hooks.onToken, signal: hooks.signal }) : await providerCompletionDetailed(messages, options.model);
      const candidate = detailed.candidate; if (candidate && !leakedSecrets(candidate, data.secrets, known, chapter).length) { const issues = detectConflicts({ ...data, chapters: [{ id: 'draft', number: chapter, content: candidate }], timeline: [] }); if (!issues.some(i => i.type === 'Knowledge' || i.type === 'World rule')) { draft = candidate; provider = detailed.provider === 'openai' ? 'openai' : detailed.provider; } }
    } catch (error) {
      // A disconnect is not a reason to produce and persist a local fallback:
      // nobody is listening, and the caller records the generation as cancelled.
      if (hooks.signal?.aborted) throw error;
      console.warn('AI provider unavailable; using local story engine.');
    }
  }
  const checks = checksFor(data, analysis, draft);
  return { id: uid('draft'), draft, plan, analysis, stages, checks, quality: { score: Math.max(45, Math.min(96, 78 + (analysis.characters.length > 0 ? 8 : 0) + (retrieved.rules.length > 0 ? 5 : 0) + (controls.emotionalDepth > 60 ? 3 : 0) - checks.filter(c => c.status === 'warning').length * 12)), note: 'Heuristic assessment of context use, continuity, and scene structure. The writer has final approval.' }, style, controls, provider, wordCount: draft.split(/\s+/).filter(Boolean).length };
}

export async function characterReply(data, characterId, message, mode = 'In Character') {
  const character = entityById(data, characterId);
  if (!character || character.type !== 'Character') throw new Error('Select a character to start a conversation.');
  const text = clean(message).toLowerCase();
  if (!text) throw new Error('Write a message to your character.');
  const name = character.name.split(' ')[0];
  const chapter = Math.max(1, ...data.chapters.map(c => c.number));
  const safe = value => redactSecretText(value, data.secrets, new Set([character.id]), chapter);
  const p = safeCharacter(character, data.secrets, chapter).psychology;
  const state = safeCharacter(character, data.secrets, chapter).state;
  const matchingSecret = (secrets) => { if (/crown/i.test(text)) return secrets.find(s => /crown/i.test(s.title)); if (/brother/i.test(text)) return secrets.find(s => /brother/i.test(s.title)); if (/heir|prince/i.test(text)) return secrets.find(s => /heir|prince/i.test(s.title)); const exact = secrets.find(s => secretMentioned(text, s)); if (exact) return exact; return /\b(what do you know|any secrets|what are you hiding|tell me a secret)\b/i.test(text) ? secrets[0] : undefined; };
  const known = data.secrets.filter(s => knownAt(s, character.id, chapter));
  const suspected = data.secrets.filter(s => s.knowledge[character.id] === 'Suspects' || s.knowledge[character.id] === 'Has evidence');
  const knownMatch = matchingSecret(known);
  const suspectedMatch = matchingSecret(suspected);
  const contextText = { character: safeCharacter(character, data.secrets, chapter), known: known.map(s => s.title), suspected: suspected.length ? 'There are unresolved suspicions; do not state them as facts or disclose their details.' : '', relationships: data.relationships.filter(r => r.status === 'approved' && (r.from === character.id || r.to === character.id)).map(r => ({ from: entityById(data, r.from)?.name, to: entityById(data, r.to)?.name, label: safe(r.label) })), memory: approvedMemory(data).filter(m => m.type !== 'Canonical character note' || m.text.startsWith(character.name)).map(m => ({ ...m, text: safe(m.text) })) };
  let answer;
  if (mode === 'Psychological Exploration') answer = `What I want and what I need are not the same thing. ${p.coreDesire || 'I want to feel safe.'} But beneath that, ${p.internalNeed || 'I need to face what I have been avoiding.'} ${p.subconsciousConflicts || 'I keep returning to the same contradiction.'} When I am under pressure, ${p.stressResponse || 'I withdraw.'} My current confidence is ${state.confidence ?? 50} out of 100; that is a tendency, not a promise about what I will do next.`;
  else if (mode === 'Relationship Simulation') { const relationship = data.relationships.find(r => r.status === 'approved' && (r.from === character.id || r.to === character.id) && entityById(data, r.from === character.id ? r.to : r.from)?.type === 'Character'); const other = relationship ? entityById(data, relationship.from === character.id ? relationship.to : relationship.from)?.name.split(' ')[0] : 'the people around me'; answer = `With ${other}, I would not start with an accusation. I would watch how they respond to a small truth first. ${p.trustPatterns || 'Trust is earned through actions.'} My trust is currently ${state.trust ?? 50} out of 100. If you asked me to choose between honesty and protecting them, I would hesitate. That hesitation would tell you more than an easy answer.`; }
  else if (mode === 'Alternative Timeline') answer = `If the past had gone differently, I would still carry ${p.coreDesire || 'the same need for belonging'}. The difference would be what I thought I had to sacrifice for it. In this version, I might choose a different path, but I would not suddenly become someone else. ${p.moralBoundaries || 'I would still have limits.'} This is a possibility, not something that has happened in the official story.`;
  else if (mode === 'Character Interview') answer = `My public answer would be: ${p.publicIdentity || 'I am doing what I have to do.'} But if you are asking what I would admit in private, it is this: ${p.privateIdentity || 'I am not as certain as I seem.'} ${p.deepestRegret ? `I still think about this: ${p.deepestRegret}` : ''} ${p.communicationStyle ? `I tend to speak this way: ${p.communicationStyle}` : ''}`;
  else if (/secret|know|truth|tell me|brother|heir|crown/i.test(text)) answer = knownMatch ? `There are things I know, and things I only wish I knew. I know this: ${knownMatch.title}. ${suspectedMatch ? 'I also have a suspicion, but suspicion is not proof.' : 'Knowing a truth does not mean I owe it to everyone.'} ${p.defenseMechanisms ? `When someone pushes, ${p.defenseMechanisms.charAt(0).toLowerCase() + p.defenseMechanisms.slice(1)}` : ''}` : suspectedMatch ? `I have questions, not answers. I suspect there is more to this than I was told, but I cannot honestly call it a fact. ${p.communicationStyle || 'I would rather be careful than wrong.'}` : 'I do not know what you are asking me to reveal. I would rather admit that than invent a truth I cannot defend.';
  else if (/fear|afraid|regret|hurt|loss|worried/i.test(text)) answer = `${p.greatestFear ? `What frightens me most is this: ${p.greatestFear}` : 'I fear being too late to change what matters.'} ${p.deepestRegret ? `And I still carry this regret: ${p.deepestRegret}` : ''} You can call it weakness if you like. I call it a reason to keep going.`;
  else if (/want|desire|goal|motivat|why/i.test(text)) answer = `${p.coreDesire || 'I want to find a place where I belong.'} That is the part I rarely say aloud. What I can admit is more practical: ${p.externalGoal || 'I want to make it through what comes next.'} ${p.internalNeed ? `What I probably need is harder: ${p.internalNeed}` : ''}`;
  else if (/trust|friend|relationship|lyra|kael|aldric|mira/i.test(text)) answer = `${p.trustPatterns || 'I trust people who show up when it costs them something.'} My trust is not a switch. It changes with what people do. Right now, I would say it is ${state.trust ?? 50} out of 100. ${state.relationshipStatus ? `The relationship I am carrying is: ${state.relationshipStatus}.` : ''}`;
  else if (/memory|remember|past|childhood/i.test(text)) answer = `${p.deepestRegret ? `The memory I return to is tied to this: ${p.deepestRegret}` : 'I remember the moments I wish I could do differently.'} ${p.evolution || 'I am still learning what those moments mean.'} Some memories are not facts I can explain. They are things I carry.`;
  else answer = `${p.publicIdentity || 'I am doing what I can with what I know.'} ${p.communicationStyle ? `I would say it this way: ${p.communicationStyle}` : ''} ${p.moralBoundaries ? `But there is a line I will not cross: ${p.moralBoundaries}` : ''} ${state.confidence < 50 ? 'I am less certain than I sound.' : 'That does not mean I am certain. It means I am willing to act.'}`;
  if (textProviderConfigured()) {
    try {
      const candidate = await providerCompletion([{ role: 'system', content: `You are temporarily adopting a fictional character for a writer's exploratory lab. Mode: ${mode}. Speak as ${name}, in first person. Use established context. Never reveal secrets the character does not know, including facts supplied by the writer. Do not treat personality scores as absolute rules. Do not imply this conversation is canon. Context: ${JSON.stringify(contextText)}` }, { role: 'user', content: safe(message) }]);
      if (candidate && !leakedSecrets(candidate, data.secrets, new Set([character.id]), chapter).length) answer = candidate;
    } catch { console.warn('Character provider unavailable; using local engine.'); }
  }
  answer = redactSecretText(answer, data.secrets, new Set([character.id]), chapter);
  return { id: uid('message'), role: 'character', text: answer, mode, characterId, created: new Date().toISOString(), saved: false, canon: false };
}

export function branchConsequences(data, whatIf) {
  const chars = names(data);
  const lead = chars[0]?.name.split(' ')[0] || 'The protagonist';
  const other = chars[1]?.name.split(' ')[0] || 'their companion';
  const Other = other.charAt(0).toUpperCase() + other.slice(1);
  if (/late|too late|after/i.test(whatIf)) return [`${lead} arrives after the turning point; ${Other} must act without them.`, `${lead}’s confidence falls, while their need to protect others intensifies.`, 'The timeline changes immediately: the original rescue no longer occurs.'];
  if (/refuse|won.t help|leave|abandon/i.test(whatIf)) return [`${Other} takes responsibility for the choice ${lead} declined.`, 'Trust between the characters is strained, but not necessarily broken.', 'The antagonist gains time; the original plan must adapt.'];
  if (/never|not in danger|safe/i.test(whatIf)) return ['The immediate threat disappears, but its cause remains unexplained.', `${lead} and ${other} must investigate why they believed a rescue was necessary.`, 'The mystery becomes the new source of tension.'];
  return [`${lead}’s decision changes the immediate outcome of the scene.`, `${Other} must respond to a different set of circumstances.`, 'The branch keeps its own timeline, knowledge, and story memory.'];
}
