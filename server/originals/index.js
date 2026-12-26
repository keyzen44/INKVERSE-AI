import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ORIGINAL_AUTHOR, originals } from './catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manuscriptDirectory = path.join(root, 'content', 'originals');
export const wordCount = text => String(text || '').trim().split(/\s+/u).filter(Boolean).length;

export function parseManuscript(text) {
  const headings = [...text.matchAll(/^## Chapter (\d+):\s*(.+)$/gm)];
  return headings.map((heading, index) => ({ number: Number(heading[1]), title: heading[2].trim(), content: text.slice(heading.index + heading[0].length, headings[index + 1]?.index ?? text.length).trim() }));
}

function sceneMap(text) {
  if (!text) return new Map();
  const headings = [...text.matchAll(/^## Chapter (\d+)\s*$/gm)];
  return new Map(headings.map((heading, index) => [Number(heading[1]), text.slice(heading.index + heading[0].length, headings[index + 1]?.index ?? text.length).trim().split(/\n\s*\n/).filter(Boolean)]));
}

function mergeScenes(chapters, text, interludeText) {
  if (!text && !interludeText) return chapters;
  const scenes = sceneMap(text); const interludes = sceneMap(interludeText);
  return chapters.map(chapter => {
    const scene = scenes.get(chapter.number) || []; const interlude = interludes.get(chapter.number) || [];
    if (!scene.length && !interlude.length) return chapter;
    const paragraphs = chapter.content.split(/\n\s*\n/);
    paragraphs.splice(Math.min(3, paragraphs.length), 0, ...scene);
    paragraphs.splice(Math.min(4 + scene.length, paragraphs.length), 0, ...interlude);
    return { ...chapter, content: paragraphs.join('\n\n') };
  });
}

export function loadOriginals() {
  return originals.map(story => {
    const file = path.join(manuscriptDirectory, `${story.slug}.md`);
    if (!fs.existsSync(file)) throw new Error(`Missing manuscript: ${story.slug}`);
    const sceneFile = path.join(manuscriptDirectory, 'scenes', `${story.slug}.md`);
    const interludeFile = path.join(manuscriptDirectory, 'interludes', `${story.slug}.md`);
    const chapters = mergeScenes(parseManuscript(fs.readFileSync(file, 'utf8')), fs.existsSync(sceneFile) ? fs.readFileSync(sceneFile, 'utf8') : '', fs.existsSync(interludeFile) ? fs.readFileSync(interludeFile, 'utf8') : '').map(chapter => ({ ...chapter, id: `${story.slug}-chapter-${chapter.number}`, status: 'Complete', updated: story.publishedAt, revision: 1, versions: [], scenes: [], wordCount: wordCount(chapter.content) }));
    if (chapters.length < 8 || chapters.length > 12) throw new Error(`${story.title} needs 8–12 chapters; found ${chapters.length}.`);
    if (chapters.some((chapter, index) => chapter.number !== index + 1 || !chapter.title || !chapter.content)) throw new Error(`${story.title} has a missing or out-of-order chapter.`);
    const sourceVersion = crypto.createHash('sha256').update(JSON.stringify({ story, chapters })).digest('hex');
    return { ...story, chapters, wordCount: chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0), sourceVersion };
  });
}

const publicCharacter = character => ({ id: character.id, name: character.name, age: character.age, role: character.role, description: character.description, background: character.background, personality: character.personality, motivations: character.motivations, strengths: character.strengths, weaknesses: character.weaknesses, relationships: character.relationships, arc: character.arc, major: character.major });

export function buildOriginalNovel(story) {
  const entities = story.characters.map((character, index) => ({ id: character.id, type: 'Character', name: character.name, description: character.description, role: character.role, color: index === 0 ? '#60dfbd' : '#a18cf5', featured: character.major, x: 120 + (index * 115) % 520, y: 90 + (index * 73) % 210, defaultX: 120 + (index * 115) % 520, defaultY: 90 + (index * 73) % 210, profile: { age: String(character.age), background: character.background, personality: character.personality, motivations: character.motivations, fears: character.fears, strengths: character.strengths, weaknesses: character.weaknesses, relationships: character.relationships, arc: character.arc }, notes: [] }));
  const relationships = story.characters.slice(1).map((character, index) => ({ id: `${story.slug}-connection-${index + 1}`, from: story.characters[0].id, to: character.id, label: character.major ? 'Connected to' : 'Knows', status: 'approved', description: character.relationships }));
  const chapters = story.chapters.map(({ wordCount: count, ...chapter }) => chapter);
  const publication = { visibility: 'public', chapters: Object.fromEntries(chapters.map(chapter => [chapter.id, { published: true, publishAt: null }])), warnings: [] };
  return {
    id: story.id, title: story.title, genre: story.genre, genres: story.genres, description: story.description, shortDescription: story.shortDescription, synopsis: story.synopsis, setting: story.setting, conflict: story.conflict, cover: story.cover, coverStatus: story.coverStatus, ownerId: ORIGINAL_AUTHOR.id, author: ORIGINAL_AUTHOR.name, authorId: ORIGINAL_AUTHOR.id, platformManaged: true, collection: story.collection, featured: story.featured, featuredOrder: story.featuredOrder, completionStatus: story.completionStatus, publishedAt: story.publishedAt, updated: story.publishedAt, wordCount: story.wordCount, sourceVersion: story.sourceVersion, chapterCount: chapters.length, mainBranchId: 'main', activeBranchId: 'main', publication,
    development: { conflict: story.conflict, outline: story.outline, ending: story.ending, characters: story.characters },
    publicCharacters: story.characters.map(publicCharacter),
    branches: [{ id: 'main', name: 'Main storyline', description: 'Published INKVERSE Originals manuscript.', forkChapter: 0, status: 'main', created: story.publishedAt, consequences: [], data: { entities, relationships, secrets: [], chapters, timeline: story.outline.map((description, index) => ({ id: `${story.slug}-event-${index + 1}`, title: chapters[index].title, chapter: index + 1, date: `Chapter ${index + 1}`, description, entityIds: [story.characters[0].id], type: 'Story event' })), chats: {}, notes: [], memory: [], dismissedConflicts: [], assets: [{ id: `${story.slug}-cover`, name: `${story.title} cover`, type: 'Cover', url: story.cover, entityId: null }] } }],
  };
}

export function seedOriginals(data, loaded = loadOriginals()) {
  data.novels ||= []; data.accounts ||= []; data.platformAuthors ||= [];
  const result = { added: [], updated: [], skipped: [], collisions: [], authorAdded: false };
  if (!data.platformAuthors.some(item => item.id === ORIGINAL_AUTHOR.id)) { data.platformAuthors.push({ id: ORIGINAL_AUTHOR.id, name: ORIGINAL_AUTHOR.name, bio: ORIGINAL_AUTHOR.bio, managed: true }); result.authorAdded = true; }
  for (const story of loaded) {
    const existing = data.novels.find(novel => novel.id === story.id);
    if (existing) { if (!existing.platformManaged || existing.ownerId !== ORIGINAL_AUTHOR.id) { result.collisions.push(`Novel ID ${story.id} is occupied by existing user content.`); continue; } if (existing.sourceVersion === story.sourceVersion) { result.skipped.push(story.id); continue; } const index = data.novels.indexOf(existing); data.novels[index] = buildOriginalNovel(story); result.updated.push(story.id); continue; }
    data.novels.push(buildOriginalNovel(story)); result.added.push(story.id);
  }
  return result;
}

export function validateOriginals(loaded = loadOriginals(), minimum = 1000) {
  const issues = [];
  if (loaded.length !== 10) issues.push(`Expected 10 originals, found ${loaded.length}.`);
  if (new Set(loaded.map(story => story.id)).size !== loaded.length) issues.push('Duplicate story IDs.');
  for (const story of loaded) {
    if (!story.ending || !story.synopsis || !story.setting || !story.conflict) issues.push(`${story.title}: missing development metadata.`);
    if (!story.characters.some(character => character.major)) issues.push(`${story.title}: no major character.`);
    if (!fs.existsSync(path.join(root, 'public', story.cover.replace(/^\//, '')))) issues.push(`${story.title}: cover is missing.`);
    for (const chapter of story.chapters) if (chapter.wordCount < minimum) issues.push(`${story.title}, chapter ${chapter.number}: ${chapter.wordCount} words (minimum ${minimum}).`);
    if (new Set(story.chapters.map(chapter => chapter.content)).size !== story.chapters.length) issues.push(`${story.title}: duplicate chapter content.`);
  }
  return issues;
}
