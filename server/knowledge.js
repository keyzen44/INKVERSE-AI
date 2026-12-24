const normalize = text => String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const escape = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const flexible = text => escape(normalize(text)).replace(/ /g, '[^\\p{L}\\p{N}]+');
const stop = new Set('the a an and or of to is are was were be been being in on at for with from that this it its his her their my your our as if but by not still into than about has have had do does did can could would should will may might who what when where why how'.split(' '));
const words = text => [...new Set(normalize(text).split(' ').filter(word => word && word.length > 2 && !stop.has(word)))];
const snippets = secret => String(secret.description || '').split(/[.!?;]+/).map(s => s.trim()).filter(s => s.length >= 14);

export function secretPatterns(secret) {
  const patterns = [];
  if (secret.id === 'secret-brother') patterns.push(/\b(?:brother|sibling)\b[^.!?\n]{0,45}\b(?:alive|survived|living)\b/i, /\b(?:alive|survived|living)\b[^.!?\n]{0,45}\b(?:brother|sibling)\b/i);
  if (secret.id === 'secret-heir') patterns.push(/\b(?:not|isn['’]?t|never)\b[^.!?\n]{0,35}\b(?:biological|real|true)\s+heir\b/i, /\b(?:prince|heir)\b[^.!?\n]{0,35}\b(?:adopted|not the heir)\b/i);
  if (secret.id === 'secret-crown') patterns.push(/\bcrown\b[^.!?\n]{0,45}\b(?:alive|not dead|still lives|changed form|rebuilding|survived|not shattered)\b/i, /\b(?:alive|not dead|still lives|changed form|rebuilding|survived|not shattered)\b[^.!?\n]{0,45}\bcrown\b/i);
  if (secret.title) patterns.push(new RegExp(flexible(secret.title), 'iu'));
  if (secret.description) patterns.push(new RegExp(flexible(secret.description), 'iu'));
  for (const snippet of snippets(secret)) if (snippet.length >= 35) patterns.push(new RegExp(flexible(snippet), 'iu'));
  return patterns;
}

export function knownAt(secret, characterId, chapter = Infinity) {
  if (secret.knowledge?.[characterId] !== 'Knows') return false;
  const revealed = secret.revealedAt?.[characterId] ?? secret.actualChapter;
  return !revealed || revealed <= chapter;
}

export function secretMentioned(text, secret) {
  if (!text) return false;
  if (secretPatterns(secret).some(pattern => pattern.test(text))) return true;
  const normalized = normalize(text);
  const candidate = new Set(words(text));
  const title = new Set(words(secret.title));
  for (const snippet of snippets(secret)) {
    const distinctive = words(snippet).filter(word => !title.has(word));
    if (distinctive.length >= 3 && distinctive.filter(word => candidate.has(word)).length >= Math.max(3, Math.ceil(distinctive.length * .7))) return true;
    const numbers = snippet.match(/\b\d{4,}\b/g) || [];
    if (numbers.some(number => new RegExp(`\\b${number}\\b`).test(normalized))) return true;
  }
  return false;
}

export function leakedSecrets(text, secrets, knownIds = new Set(), chapter = Infinity) {
  return secrets.filter(secret => ![...knownIds].some(id => knownAt(secret, id, chapter)) && secretMentioned(text, secret));
}

export function redactSecretText(text, secrets, knownIds = new Set(), chapter = Infinity) {
  let safe = String(text || '');
  for (const secret of leakedSecrets(safe, secrets, knownIds, chapter)) {
    let replaced = safe;
    for (const pattern of secretPatterns(secret)) replaced = replaced.replace(new RegExp(pattern.source, 'giu'), 'an undisclosed truth');
    safe = replaced === safe ? 'A character faces an undisclosed truth.' : replaced;
  }
  return safe;
}

export function safeCharacter(character, secrets, chapter) {
  const copy = { name: character.name, role: character.role, description: redactSecretText(character.description, secrets, new Set([character.id]), chapter), psychology: {}, state: { ...(character.state || {}) } };
  delete copy.state.knowledge;
  if (typeof copy.state.relationshipStatus === 'string') copy.state.relationshipStatus = redactSecretText(copy.state.relationshipStatus, secrets, new Set([character.id]), chapter);
  for (const [key, value] of Object.entries(character.psychology || {})) if (key !== 'hiddenIdentity') copy.psychology[key] = redactSecretText(value, secrets, new Set([character.id]), chapter);
  return copy;
}
