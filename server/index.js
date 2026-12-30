import express from 'express';
import compression from 'compression';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { trimTrashForOwner } from './trash.js';
import { ENTITY_TYPES, KNOWLEDGE, STYLES, MODES, makeNovel } from './seed.js';
import { uid, detectConflicts, suggestConnections, generateNarrative, characterReply, branchConsequences, forkData, syncKnowledge } from './engine.js';
import { aiGuard, fail, requestContext, safeError, safeStreamError, securityConfig, securityMiddleware } from './security.js';
import { validateRequest } from './validation.js';
import { initializePositions, resetPositions } from './graph.js';
import { attachAccounts } from './accounts.js';
import { attachStudio } from './studio.js';
import { attachJournal } from './journal.js';
import { attachFoundation } from './foundation.js';
import { attachWritingStudio } from './writing-studio.js';
import { attachCharacterLab, publicCharacter } from './character-lab.js';
import { attachWorldBuilder } from './world-builder.js';
import { attachImageStudio } from './image-studio.js';
import { looksLikeHtml, sanitizeRichHtml } from './richtext.js';
import { attachReader } from './reader.js';
import { attachReaderUniverse } from './reader-universe.js';
import { generateVisual } from './visuals.js';
import { attachManga } from './manga.js';
import { attachMangaStudio } from './manga-studio.js';
import { attachCharacters } from './characters.js';
import { attachIntelligence } from './intelligence.js';
import { attachCreativeIntelligence } from './creative-intelligence.js';
import { attachStudio3d } from './studio3d.js';
import { attachConsistencyLock } from './consistency-lock.js';
import { attachAnimatic } from './animatic.js';
import { attachRooms } from './rooms.js';
import { attachCompanion } from './companion.js';
import { attachCommunity } from './community.js';
import { attachMonetization } from './monetization.js';
import { retrieveMemories } from './memory.js';
import { attachFiles, storageConfig, createStorage } from './storage.js';
import { startJobs, jobsStatus, runDueJobs } from './jobs.js';
import { log, requestLogger } from './log.js';
import { providerStatus, textProviderConfig, imageProviderConfig, setUsageSink, providerConnectionTest } from './providers.js';
import { postgresEnabled, createPostgresBackendFromEnv } from './postgres.js';
import { isServerless, persistenceMiddleware, cronJobsHandler } from './runtime.js';
import { attachDemo, demoEnabled } from './demo.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverless = isServerless();
const demoMode = demoEnabled();
const app = express();
const server = http.createServer(app);
const store = new Store();
const storage = createStorage();
const security = securityConfig();
const guardAi = aiGuard();
let jobTimer = null;
let readyError = null;
setUsageSink(({ provider, model, inputTokens, outputTokens, estimatedCostUsd }) => { const totals = store.data.aiUsage ||= {}; const entry = totals[provider] ||= { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 }; entry.requests += 1; entry.inputTokens += inputTokens || 0; entry.outputTokens += outputTokens || 0; entry.estimatedCostUsd = Math.round((entry.estimatedCostUsd + (estimatedCostUsd || 0)) * 1e6) / 1e6; entry.lastModel = model || entry.lastModel || ''; entry.updated = new Date().toISOString(); const actor = requestContext.getStore()?.identity || 'local'; const mine = (store.data.aiUsageByUser ||= {})[actor] ||= { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, updated: '' }; mine.requests += 1; mine.inputTokens += inputTokens || 0; mine.outputTokens += outputTokens || 0; mine.estimatedCostUsd = Math.round((mine.estimatedCostUsd + (estimatedCostUsd || 0)) * 1e6) / 1e6; mine.updated = new Date().toISOString(); store.save(); });
server.requestTimeout = 30000;
server.headersTimeout = 15000;
app.disable('x-powered-by');
// Behind a reverse proxy, req.ip (rate-limit keys) must reflect the real
// client. Opt-in via INKVERSE_TRUST_PROXY (hop count, 'true', or a comma
// list of trusted proxy IPs) — never enable blindly: X-Forwarded-For is
// spoofable when no trusted proxy sanitizes it.
const trustProxy = process.env.INKVERSE_TRUST_PROXY?.trim();
if (trustProxy) {
  if (/^\d+$/.test(trustProxy)) app.set('trust proxy', Number(trustProxy));
  else if (trustProxy === 'true') app.set('trust proxy', true);
  else app.set('trust proxy', trustProxy.split(',').map(v => v.trim()).filter(Boolean));
}
app.use(requestLogger());
app.use(securityMiddleware(security, store));
// Compress text responses (HTML, JS, CSS, JSON) before they leave the app.
// Server-sent events and pre-encoded bodies are never buffered through the
// compressor, so streaming generation keeps working.
app.use(compression({
  threshold: 1024,
  filter: (req, res) => {
    const type = String(res.getHeader('Content-Type') || '');
    if (type.includes('text/event-stream')) return false;
    if (res.getHeader('Content-Encoding')) return false;
    return compression.filter(req, res);
  },
}));
if (serverless) app.use(persistenceMiddleware(store));
if (process.env.NODE_ENV === 'production') app.use((_req, res, next) => { res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; media-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"); next(); });
app.use('/api', (req, _res, next) => { const modelUpload = ['POST', 'PUT'].includes(req.method) && ((req.originalUrl || '').split('?')[0].endsWith('/design/model') || (req.originalUrl || '').split('?')[0].endsWith('/design/model/chunks') || /\/design\/model\/chunks\/[^/]+\/\d+$/.test((req.originalUrl || '').split('?')[0]) || (req.originalUrl || '').split('?')[0].endsWith('/assets3d/model')); if (!modelUpload && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.headers['content-type'] && (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) > 0) && !req.is('application/json')) return next(fail(415, 'Use application/json for request bodies.')); next(); });
// Image uploads arrive as base64 data URLs, so that one route family gets a
// larger body limit. Everything else keeps the strict 3 MB parser limit.
app.use('/api/novels/:id/images/upload', express.json({ limit: process.env.INKVERSE_IMAGE_UPLOAD_LIMIT || '12mb' }));
app.use(express.json({ limit: '3mb' }));
// One explicit AI gate for every provider-calling route, including routes that
// register through a module-local wrapper instead of the local route() helper.
// It runs after body parsing because duplicate detection reads the request body.
app.use('/api', guardAi);
attachAccounts(app, store);
attachFoundation(app, store);
attachWritingStudio(app, store);
attachCharacterLab(app, store);
attachWorldBuilder(app, store);
attachStudio(app, store);
attachJournal(app, store);
attachReaderUniverse(app, store);
attachReader(app, store);
attachManga(app, store);
attachMangaStudio(app, store, storage);
attachIntelligence(app, store);
attachCreativeIntelligence(app, store);
attachStudio3d(app, store);
attachConsistencyLock(app, store);
attachAnimatic(app, store);
attachRooms(app, store);
attachCompanion(app, store);
attachCommunity(app, store);
attachMonetization(app, store);
attachCharacters(app, store);
attachFiles(app, store, storage);
attachImageStudio(app, store, storage);
if (demoMode) attachDemo(app, store);
const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); if (req.method === 'DELETE' || req.route.path.endsWith('/promote') || req.route.path.endsWith('/graph/reset')) store.backup(); return fn(req, res); }).catch(next);
const get = req => { const novel = store.novel(req.params.id); const branch = store.branch(novel, req.body?.branchId || req.query.branchId); return { novel, branch, data: branch.data }; };
const required = (value, message) => { if (!value || !String(value).trim()) throw Object.assign(new Error(message), { status: 400 }); return String(value).trim(); };
const find = (list, id, label = 'Item') => { const item = list.find(e => e.id === id); if (!item) throw Object.assign(new Error(`${label} not found.`), { status: 404 }); return item; };
const touch = novel => { novel.updated = new Date().toISOString(); for (const branch of novel.branches) { initializePositions(branch.data); syncKnowledge(branch.data); } store.save(); };
const clearAvatar = (data, asset, entityId = asset.entityId) => { for (const entity of data.entities) { if (entity.avatar !== asset.url || (entityId && entity.id !== entityId)) continue; const replacement = data.assets.find(a => a.id !== asset.id && a.entityId === entity.id); if (replacement) entity.avatar = replacement.url; else delete entity.avatar; } };
const linkAsset = (data, asset, entityId) => { if (asset.entityId && asset.entityId !== entityId) clearAvatar(data, asset); asset.entityId = entityId || null; if (asset.entityId) find(data.entities, asset.entityId, 'Entity').avatar = asset.url; };
const snapshot = (novel, branch) => { initializePositions(branch.data); syncKnowledge(branch.data); return ({ ...novel, branches: novel.branches.map(({ data, ...b }) => b), branchId: branch.id, branchName: branch.name, branchStatus: branch.status, data: branch.data, conflicts: detectConflicts(branch.data), stats: { entities: branch.data.entities.length, characters: branch.data.entities.filter(e => e.type === 'Character').length, relationships: branch.data.relationships.filter(r => r.status === 'approved').length, suggestions: branch.data.relationships.filter(r => r.status === 'suggested').length, chapters: branch.data.chapters.length, secrets: branch.data.secrets.length, branches: novel.branches.filter(b => b.status !== 'archived').length, words: branch.data.chapters.reduce((sum, c) => sum + (c.content || '').split(/\s+/).filter(Boolean).length, 0) } }); };

app.get('/api/health', (_req, res) => res.json({ ok: true, mode: demoMode ? 'demo' : 'configured', demo: demoMode, provider: textProviderConfig().id === 'local' ? 'local' : textProviderConfig().id, imageProvider: imageProviderConfig().id, database: demoMode ? 'ephemeral' : postgresEnabled() ? 'postgres' : 'json', storage: demoMode ? 'demo' : storageConfig().provider, version: '1.0.0' }));
app.get('/api/health/ready', async (_req, res) => { const checks = { store: 'ok', mode: demoMode ? 'demo' : 'configured', database: demoMode ? 'ephemeral' : postgresEnabled() ? 'postgres' : 'json' }; try { if (store.postgres) await Promise.race([store.postgres.ping(), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000))]); } catch { checks.database = 'unavailable'; return res.status(503).json({ ok: false, checks }); } res.json({ ok: true, checks }); });
app.get('/api/providers/status', (req, res) => { if (!req.inkverseAuth?.admin && !req.inkverseAuth?.user) return res.status(401).json({ error: 'Sign in to view provider status.' }); const body = { ...providerStatus(), yourUsage: store.data.aiUsageByUser?.[req.inkverseAuth?.identity || 'local'] || null, database: postgresEnabled() ? 'postgres' : 'json', storage: storageConfig().provider }; // Workspace-wide spend is operator data, not reader data.
  if (req.inkverseAuth?.admin) body.persistedUsage = store.data.aiUsage || {};
  res.json(body); });
app.get('/api/jobs/status', (req, res) => { if (!req.inkverseAuth?.admin && !req.inkverseAuth?.user) return res.status(401).json({ error: 'Sign in to view job status.' }); res.json(jobsStatus(store, jobTimer?.every)); });
const providerTestHits = new Map();
const providerTestAllowed = req => { const key = req.inkverseAuth?.user?.id || req.inkverseAuth?.identity || req.ip || 'local'; const now = Date.now(); const hits = (providerTestHits.get(key) || []).filter(t => now - t < 60000); if (hits.length >= 10) return false; hits.push(now); providerTestHits.set(key, hits); return true; };
app.post('/api/providers/test', async (req, res) => { if (!req.inkverseAuth?.admin && !req.inkverseAuth?.user) return res.status(401).json({ error: 'Sign in to test providers.' }); if (!providerTestAllowed(req)) return res.status(429).json({ error: 'Too many provider tests. Please wait a minute.' }); res.json(await providerConnectionTest()); });
app.get('/api/options', (_req, res) => res.json({ entityTypes: ENTITY_TYPES, knowledge: KNOWLEDGE, styles: STYLES, modes: MODES }));
app.get('/api/novels', (req, res) => res.json(store.data.novels.filter(n => !n.platformManaged && (req.inkverseAuth.admin || req.inkverseAuth.projects.includes(n.id))).map(n => ({ id: n.id, title: n.title, genre: n.genre, cover: n.cover, updated: n.updated, branchCount: n.branches.filter(b => b.status !== 'archived').length }))));
app.post('/api/novels', route((req, res) => { const title = required(req.body.title, 'Give your story a title.'); const novel = makeNovel(title, req.body.genre || 'Fantasy'); if (req.inkverseAuth?.user) novel.ownerId = req.inkverseAuth.user.id; if (req.body.description) novel.description = req.body.description; store.data.novels.push(novel); store.save(); res.status(201).json(snapshot(novel, novel.branches[0])); }));
app.get('/api/novels/:id', route((req, res) => { const { novel, branch } = get(req); res.json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id', route((req, res) => { const { novel, branch, data } = get(req); if (req.body.title !== undefined) novel.title = required(req.body.title, 'A title is required.'); if (req.body.genre !== undefined) novel.genre = req.body.genre; if (req.body.description !== undefined) novel.description = req.body.description; if (req.body.coverAssetId !== undefined) { if (req.body.coverAssetId === null || req.body.coverAssetId === '') novel.cover = '/assets/cover.jpg'; else { const coverAsset = data.assets.find(a => a.id === req.body.coverAssetId); if (!coverAsset) throw Object.assign(new Error('Choose a cover from this story\'s asset library.'), { status: 400 }); novel.cover = coverAsset.url; } } touch(novel); res.json(snapshot(novel, branch)); }));
app.get('/api/novels/:id/export', route((req, res) => { const { novel } = get(req); const filename = novel.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'story'; res.setHeader('Content-Disposition', `attachment; filename="${filename}.json"`); res.json(novel); }));
app.delete('/api/novels/:id', route((req, res) => {
  // Phase 2 — recoverable deletion: a story goes to the trash document and can
  // be restored from /api/trash. Purging is an explicit, confirmed action.
  const { novel } = get(req);
  store.data.trash = Array.isArray(store.data.trash) ? store.data.trash : [];
  const owner = novel.ownerId || req.inkverseAuth?.user?.id || req.inkverseAuth?.identity || 'local';
  store.data.trash.unshift({ ...novel, trashedAt: new Date().toISOString(), trashedBy: owner });
  trimTrashForOwner(store.data, owner);
  store.data.novels = store.data.novels.filter(n => n.id !== novel.id);
  store.save();
  res.json({ ok: true, trashed: true, id: novel.id, title: novel.title, restore: `POST /api/trash/${novel.id}/restore` });
}));

app.post('/api/novels/:id/entities', route((req, res) => { const { novel, branch, data } = get(req); const name = required(req.body.name, 'An entity name is required.'); if (!ENTITY_TYPES.includes(req.body.type)) throw Object.assign(new Error('Choose a valid entity type.'), { status: 400 }); const entity = { id: uid('entity'), name, type: req.body.type, description: req.body.description || '', role: req.body.role || '', color: ({ Character: '#60dfbd', Location: '#9e8cf5', Event: '#e9ad68', 'Historical event': '#e9ad68', Secret: '#ef839b', Object: '#e9ad68', Organization: '#7bb8f5', 'World rule': '#e9ad68', 'Plot thread': '#7bb8f5', Ability: '#60dfbd', Mystery: '#ef839b', Relationship: '#9e8cf5' })[req.body.type], x: 100 + (data.entities.length * 97) % 580, y: 65 + (data.entities.length * 71) % 245, defaultX: 100 + (data.entities.length * 97) % 580, defaultY: 65 + (data.entities.length * 71) % 245, notes: [] }; if (entity.type === 'Character') { entity.psychology = {}; entity.state = { trust: 50, emotionalStability: 50, loyalty: 50, confidence: 50, motivation: 50, physicalCondition: 100, relationshipStatus: '', knowledge: [], chapter: 1 }; entity.stateHistory = []; } data.entities.push(entity); touch(novel); res.status(201).json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id/entities/:entityId', route((req, res) => { const { novel, branch, data } = get(req); const entity = find(data.entities, req.params.entityId, 'Entity'); if (req.body.name !== undefined) entity.name = required(req.body.name, 'An entity name is required.'); if (req.body.description !== undefined) entity.description = req.body.description; if (req.body.role !== undefined) entity.role = req.body.role; if (req.body.quote !== undefined) entity.quote = req.body.quote; if (req.body.avatar !== undefined) { if (req.body.avatar === null) delete entity.avatar; else entity.avatar = req.body.avatar; } if (req.body.psychology) entity.psychology = { ...entity.psychology, ...req.body.psychology }; if (req.body.profile) entity.profile = { ...entity.profile, ...req.body.profile }; if (req.body.state) entity.state = { ...entity.state, ...req.body.state }; if (req.body.x !== undefined) entity.x = Number(req.body.x); if (req.body.y !== undefined) entity.y = Number(req.body.y); touch(novel); res.json(snapshot(novel, branch)); }));
app.delete('/api/novels/:id/entities/:entityId', route((req, res) => { const { novel, branch, data } = get(req); find(data.entities, req.params.entityId, 'Entity'); data.entities = data.entities.filter(e => e.id !== req.params.entityId); data.relationships = data.relationships.filter(r => r.from !== req.params.entityId && r.to !== req.params.entityId); data.secrets.forEach(s => { delete s.knowledge[req.params.entityId]; delete s.revealedAt?.[req.params.entityId]; if (s.entityId === req.params.entityId) s.entityId = null; }); data.timeline.forEach(event => { event.entityIds = event.entityIds.filter(id => id !== req.params.entityId); }); data.assets.forEach(asset => { if (asset.entityId === req.params.entityId) asset.entityId = null; }); delete data.chats[req.params.entityId]; data.entities.forEach(e => { if (e.state?.relationshipTrust) delete e.state.relationshipTrust[req.params.entityId]; for (const state of e.stateHistory || []) if (state.relationshipTrust) delete state.relationshipTrust[req.params.entityId]; }); touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/graph/reset', route((req, res) => { const { novel, branch, data } = get(req); resetPositions(data); touch(novel); res.json(snapshot(novel, branch)); }));

app.post('/api/novels/:id/relationships', route((req, res) => { const { novel, branch, data } = get(req); if (req.body.from === req.body.to) throw Object.assign(new Error('Choose two different entities.'), { status: 400 }); find(data.entities, req.body.from, 'Source entity'); find(data.entities, req.body.to, 'Target entity'); const label = required(req.body.label, 'Give this connection a label.'); const duplicate = data.relationships.find(r => r.from === req.body.from && r.to === req.body.to && r.label.toLowerCase() === label.toLowerCase() && r.status === 'approved'); if (duplicate) throw Object.assign(new Error('This connection already exists.'), { status: 400 }); data.relationships.push({ id: uid('relationship'), from: req.body.from, to: req.body.to, label, description: req.body.description || '', status: 'approved', ...(req.body.strength !== undefined ? { strength: req.body.strength } : {}), ...(req.body.fromChapter !== undefined ? { fromChapter: req.body.fromChapter } : {}), ...(req.body.toChapter !== undefined ? { toChapter: req.body.toChapter } : {}), ...(req.body.kind ? { kind: req.body.kind } : {}) }); touch(novel); res.status(201).json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id/relationships/:relationshipId', route((req, res) => { const { novel, branch, data } = get(req); const relationship = find(data.relationships, req.params.relationshipId, 'Connection'); const label = req.body.label ?? relationship.label; const status = req.body.status ?? relationship.status; if (status === 'approved' && data.relationships.some(r => r.id !== relationship.id && r.from === relationship.from && r.to === relationship.to && r.label.toLowerCase() === label.toLowerCase() && r.status === 'approved')) throw fail(400, 'This connection already exists.'); if (req.body.label !== undefined) relationship.label = label; if (req.body.description !== undefined) relationship.description = req.body.description; if (req.body.status) relationship.status = status; if (req.body.strength !== undefined) relationship.strength = req.body.strength; if (req.body.fromChapter !== undefined) relationship.fromChapter = req.body.fromChapter; if (req.body.toChapter !== undefined) relationship.toChapter = req.body.toChapter; if (req.body.kind !== undefined) relationship.kind = req.body.kind; touch(novel); res.json(snapshot(novel, branch)); }));
app.delete('/api/novels/:id/relationships/:relationshipId', route((req, res) => { const { novel, branch, data } = get(req); find(data.relationships, req.params.relationshipId, 'Connection'); data.relationships = data.relationships.filter(r => r.id !== req.params.relationshipId); touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/suggestions', route((req, res) => { const { novel, branch, data } = get(req); const suggestions = suggestConnections(data); data.relationships.push(...suggestions); touch(novel); res.json({ suggestions, story: snapshot(novel, branch) }); }));

app.post('/api/novels/:id/characters/:characterId/state', route((req, res) => { const { novel, branch, data } = get(req); const character = find(data.entities, req.params.characterId, 'Character'); if (character.type !== 'Character') throw Object.assign(new Error('This entity is not a character.'), { status: 400 }); const chapter = Number(req.body.chapter || 1); const state = { ...character.state, ...req.body.state, chapter }; character.state = state; character.stateHistory = (character.stateHistory || []).filter(s => s.chapter !== chapter); character.stateHistory.push({ chapter, ...state }); character.stateHistory.sort((a, b) => a.chapter - b.chapter); touch(novel); res.json(snapshot(novel, branch)); }));

app.post('/api/novels/:id/secrets', route((req, res) => { const { novel, branch, data } = get(req); const title = required(req.body.title, 'A secret needs a title.'); const secret = { id: uid('secret'), title, description: req.body.description || '', knowledge: Object.fromEntries(data.entities.filter(e => e.type === 'Character').map(c => [c.id, 'Does not know'])), plannedChapter: Number(req.body.plannedChapter || 1), actualChapter: null, consequences: req.body.consequences || '', notes: '', revealedAt: {}, entityId: req.body.entityId || null }; data.secrets.push(secret); if (!secret.entityId) { const entity = { id: uid('entity'), type: 'Secret', name: title, description: secret.description, color: '#ef839b', x: 300, y: 180, notes: [] }; data.entities.push(entity); secret.entityId = entity.id; } touch(novel); res.status(201).json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id/secrets/:secretId', route((req, res) => { const { novel, branch, data } = get(req); const secret = find(data.secrets, req.params.secretId, 'Secret'); if (req.body.title !== undefined) secret.title = required(req.body.title, 'A secret needs a title.'); for (const key of ['description', 'plannedChapter', 'actualChapter', 'consequences', 'notes']) if (req.body[key] !== undefined) secret[key] = req.body[key]; if (req.body.characterId && req.body.knowledge) { if (!KNOWLEDGE.includes(req.body.knowledge)) throw Object.assign(new Error('Invalid knowledge state.'), { status: 400 }); secret.knowledge[req.body.characterId] = req.body.knowledge; if (req.body.knowledge === 'Knows') secret.revealedAt[req.body.characterId] = req.body.chapter || secret.revealedAt[req.body.characterId] || secret.actualChapter || secret.plannedChapter || 1; else delete secret.revealedAt[req.body.characterId]; } if (req.body.knowledgeMap) { secret.knowledge = { ...secret.knowledge, ...req.body.knowledgeMap }; for (const [id, status] of Object.entries(req.body.knowledgeMap)) { if (status === 'Knows' && !secret.revealedAt[id]) secret.revealedAt[id] = req.body.chapter || secret.actualChapter || secret.plannedChapter || 1; else if (status !== 'Knows') delete secret.revealedAt[id]; } } if (secret.entityId) { const entity = data.entities.find(e => e.id === secret.entityId); if (entity && entity.type === 'Secret' && req.body.title) entity.name = req.body.title; } touch(novel); res.json(snapshot(novel, branch)); }));

app.delete('/api/novels/:id/secrets/:secretId', route((req, res) => { const { novel, branch, data } = get(req); const secret = find(data.secrets, req.params.secretId, 'Secret'); data.secrets = data.secrets.filter(s => s.id !== secret.id); if (secret.entityId && !data.secrets.some(s => s.entityId === secret.entityId)) { const linked = data.entities.find(e => e.id === secret.entityId); if (linked?.type === 'Secret') { data.entities = data.entities.filter(e => e.id !== secret.entityId); data.relationships = data.relationships.filter(r => r.from !== secret.entityId && r.to !== secret.entityId); } } touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/chapters', route((req, res) => { const { novel, branch, data } = get(req); const title = required(req.body.title, 'Give the chapter a title.'); const safeContent = typeof req.body.content === 'string' && looksLikeHtml(req.body.content) ? sanitizeRichHtml(req.body.content) : (req.body.content || ''); const chapter = { id: uid('chapter'), number: Number(req.body.number || (Math.max(0, ...data.chapters.map(c => c.number)) + 1)), title, content: safeContent, status: req.body.status || 'Draft', updated: new Date().toISOString(), revision: 1, versions: [], scenes: [] }; if (data.chapters.some(c => c.number === chapter.number)) throw Object.assign(new Error('A chapter with this number already exists.'), { status: 400 }); data.chapters.push(chapter); data.chapters.sort((a, b) => a.number - b.number); touch(novel); res.status(201).json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id/chapters/:chapterId', route((req, res) => { const { novel, branch, data } = get(req); const chapter = find(data.chapters, req.params.chapterId, 'Chapter'); if (typeof req.body.content === 'string' && looksLikeHtml(req.body.content)) req.body.content = sanitizeRichHtml(req.body.content); if (req.body.expectedRevision !== undefined && req.body.expectedRevision !== (chapter.revision || 1)) throw fail(409, 'This chapter changed elsewhere. Reload it before saving.'); if (req.body.content !== undefined || req.body.title !== undefined) { if ((req.body.content !== undefined && chapter.content !== req.body.content) || (req.body.title !== undefined && chapter.title !== req.body.title)) { chapter.versions = chapter.versions || []; if (chapter.content || chapter.title) chapter.versions.unshift({ id: uid('version'), title: chapter.title, content: chapter.content || '', created: new Date().toISOString(), revision: chapter.revision || 1 }); chapter.versions = chapter.versions.slice(0, 30); chapter.revision = (chapter.revision || 1) + 1; } } if (req.body.title !== undefined) chapter.title = required(req.body.title, 'A chapter needs a title.'); for (const key of ['content', 'status']) if (req.body[key] !== undefined) chapter[key] = req.body[key]; chapter.updated = new Date().toISOString(); touch(novel); res.json(snapshot(novel, branch)); }));
app.delete('/api/novels/:id/chapters/:chapterId', route((req, res) => { const { novel, branch, data } = get(req); find(data.chapters, req.params.chapterId, 'Chapter'); data.chapters = data.chapters.filter(c => c.id !== req.params.chapterId); touch(novel); res.json(snapshot(novel, branch)); }));

app.post('/api/novels/:id/generate', route(async (req, res) => { const { novel, data } = get(req); const options = { ...req.body, projectMemories: retrieveMemories(novel.memories || [], `${req.body.prompt || req.body.input || ''}`, { limit: 6 }).map(entry => entry.memory) }; const result = await generateNarrative(data, options); res.json(result); }));
app.post('/api/novels/:id/generate/stream', route(async (req, res) => {
  const { data, novel } = get(req);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  const send = (event, payload) => { if (!controller.signal.aborted && !res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`); };
  const controller = new AbortController();
  const onClose = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', onClose);
  try {
    const result = await generateNarrative(data, { ...req.body, projectMemories: retrieveMemories(novel.memories || [], `${req.body.prompt || req.body.input || ''}`, { limit: 6 }).map(entry => entry.memory) }, { onToken: delta => send('token', { delta }), signal: controller.signal });
    send('done', { result });
  } catch (error) {
    // Client disconnects are expected; do not try to write to a closed socket.
    if (!controller.signal.aborted) send('error', safeStreamError(error));
  } finally {
    res.off('close', onClose);
    if (!res.writableEnded && !res.destroyed) res.end();
  }
}));
app.post('/api/novels/:id/visuals/generate', route(async (req, res) => { get(req); res.json(await generateVisual(req.body)); }));
app.post('/api/novels/:id/chat', route(async (req, res) => { const { novel, branch, data } = get(req); const character = find(data.entities, req.body.characterId, 'Character'); if (character.type !== 'Character') throw Object.assign(new Error('This entity is not a character.'), { status: 400 }); if (req.body.mode && !MODES.includes(req.body.mode)) throw Object.assign(new Error('Choose a valid conversation mode.'), { status: 400 }); const message = required(req.body.message, 'Write a message to your character.'); const reply = await characterReply(data, character.id, message, req.body.mode || 'In Character'); if (!data.chats[character.id]) data.chats[character.id] = []; data.chats[character.id].push({ id: uid('message'), role: 'writer', text: message, created: new Date().toISOString() }, reply); touch(novel); res.json({ reply, story: snapshot(novel, branch) }); }));
app.post('/api/novels/:id/chat/:messageId/notes', route((req, res) => { const { novel, branch, data } = get(req); const character = find(data.entities, req.body.characterId, 'Character'); const message = find(data.chats[character.id] || [], req.params.messageId, 'Message'); if (message.role !== 'character') throw Object.assign(new Error('Only character replies can be saved.'), { status: 400 }); if (!message.saved) { character.notes = character.notes || []; character.notes.push({ id: uid('note'), text: message.text, source: 'Character lab', created: new Date().toISOString() }); message.saved = true; } touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/chat/:messageId/canon', route((req, res) => { const { novel, branch, data } = get(req); const character = find(data.entities, req.body.characterId, 'Character'); const message = find(data.chats[character.id] || [], req.params.messageId, 'Message'); if (message.role !== 'character') throw Object.assign(new Error('Only character replies can be made canon.'), { status: 400 }); if (!message.canon) { const chapter = Number(req.body.chapter || Math.max(1, ...data.chapters.map(c => c.number))); data.memory.push({ id: uid('memory'), text: `${character.name}: ${message.text}`, chapter, type: 'Canonical character note', source: 'Character lab' }); message.canon = true; } touch(novel); res.json(snapshot(novel, branch)); }));

app.post('/api/novels/:id/branches', route((req, res) => { const { novel, branch, data } = get(req); const name = required(req.body.name, 'Name your alternative storyline.'); const forkChapter = Number(req.body.forkChapter || 0); const newBranch = { id: uid('branch'), name, description: req.body.description || '', forkChapter, status: 'active', created: new Date().toISOString(), consequences: branchConsequences(data, req.body.description || name), data: forkData(data, forkChapter) }; if (req.body.description) newBranch.data.memory.push({ id: uid('memory'), text: req.body.description, chapter: forkChapter, type: 'Branch event' }); novel.branches.push(newBranch); touch(novel); res.status(201).json(snapshot(novel, newBranch)); }));
app.post('/api/novels/:id/branches/:branchId/select', route((req, res) => { const novel = store.novel(req.params.id); const branch = find(novel.branches, req.params.branchId, 'Branch'); novel.activeBranchId = branch.id; touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/branches/:branchId/archive', route((req, res) => { const novel = store.novel(req.params.id); const branch = find(novel.branches, req.params.branchId, 'Branch'); if (branch.id === novel.mainBranchId) throw Object.assign(new Error('The main storyline cannot be archived. Promote another branch first.'), { status: 400 }); branch.status = branch.status === 'archived' ? 'active' : 'archived'; if (branch.status === 'archived' && novel.activeBranchId === branch.id) novel.activeBranchId = novel.mainBranchId; touch(novel); res.json(snapshot(novel, store.branch(novel))); }));
app.post('/api/novels/:id/branches/:branchId/promote', route((req, res) => { const novel = store.novel(req.params.id); const branch = find(novel.branches, req.params.branchId, 'Branch'); if (branch.id === novel.mainBranchId) throw Object.assign(new Error('This branch is already the main storyline.'), { status: 400 }); const oldMain = find(novel.branches, novel.mainBranchId, 'Main branch'); oldMain.status = 'archived'; if (!oldMain.name.endsWith(' (backup)')) oldMain.name = `${oldMain.name} (backup)`; branch.status = 'main'; novel.mainBranchId = branch.id; novel.activeBranchId = branch.id; touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/branches/:branchId/merge', route((req, res) => { const novel = store.novel(req.params.id); const source = find(novel.branches, req.params.branchId, 'Branch'); const target = find(novel.branches, req.body.targetId || novel.mainBranchId, 'Target branch'); if (source.id === target.id) throw Object.assign(new Error('Choose a different target branch.'), { status: 400 }); const ideas = Array.isArray(req.body.ideas) ? req.body.ideas.filter(s => typeof s === 'string' && s.trim()) : []; if (!ideas.length) throw Object.assign(new Error('Select at least one idea to merge.'), { status: 400 }); for (const idea of ideas) if (!target.data.memory.some(m => m.text?.toLowerCase() === idea.toLowerCase() && (m.type !== 'Merged idea' || m.source === source.name))) target.data.memory.push({ id: uid('memory'), text: idea, chapter: source.forkChapter, type: 'Merged idea', source: source.name }); touch(novel); res.json(snapshot(novel, target)); }));
app.get('/api/novels/:id/compare', route((req, res) => { const novel = store.novel(req.params.id); const left = find(novel.branches, req.query.left || novel.mainBranchId, 'Branch'); const right = find(novel.branches, req.query.right || novel.branches.find(b => b.id !== novel.mainBranchId)?.id, 'Branch'); res.json({ left: snapshot(novel, left), right: snapshot(novel, right) }); }));

app.post('/api/novels/:id/events', route((req, res) => { const { novel, branch, data } = get(req); const title = required(req.body.title, 'Give your event a title.'); const event = { id: uid('event'), title, chapter: Number(req.body.chapter || 1), date: req.body.date || '', description: req.body.description || '', entityIds: req.body.entityIds || [], type: req.body.type || 'Story event' }; data.timeline.push(event); data.timeline.sort((a, b) => a.chapter - b.chapter); touch(novel); res.status(201).json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id/events/:eventId', route((req, res) => { const { novel, branch, data } = get(req); const event = find(data.timeline, req.params.eventId, 'Event'); for (const key of ['title', 'chapter', 'date', 'description', 'entityIds', 'type']) if (req.body[key] !== undefined) event[key] = req.body[key]; data.timeline.sort((a, b) => a.chapter - b.chapter); touch(novel); res.json(snapshot(novel, branch)); }));
app.delete('/api/novels/:id/events/:eventId', route((req, res) => { const { novel, branch, data } = get(req); find(data.timeline, req.params.eventId, 'Event'); data.timeline = data.timeline.filter(e => e.id !== req.params.eventId); touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/memory', route((req, res) => { const { novel, branch, data } = get(req); const entry = { id: uid('memory'), text: required(req.body.text, 'Enter story memory.'), chapter: req.body.chapter || 1, type: req.body.type || 'Story memory', classification: req.body.classification || 'DRAFT', source: 'Writer', created: new Date().toISOString() }; data.memory.push(entry); touch(novel); res.status(201).json(snapshot(novel, branch)); }));
app.patch('/api/novels/:id/memory/:memoryId', route((req, res) => { const { novel, branch, data } = get(req); const entry = find(data.memory, req.params.memoryId, 'Memory'); for (const key of ['text','chapter','type','classification']) if (req.body[key] !== undefined) entry[key] = req.body[key]; touch(novel); res.json(snapshot(novel, branch)); }));
app.delete('/api/novels/:id/memory/:memoryId', route((req, res) => { const { novel, branch, data } = get(req); find(data.memory, req.params.memoryId, 'Memory'); data.memory = data.memory.filter(m => m.id !== req.params.memoryId); touch(novel); res.json(snapshot(novel, branch)); }));
app.post('/api/novels/:id/conflicts/:conflictId/resolve', route((req, res) => { const { novel, branch, data } = get(req); if (!data.dismissedConflicts.includes(req.params.conflictId)) { data.dismissedConflicts.push(req.params.conflictId); if (req.body.note) data.notes.push({ id: uid('note'), text: req.body.note, type: 'Conflict resolution', created: new Date().toISOString() }); } touch(novel); res.json(snapshot(novel, branch)); }));

app.post('/api/novels/:id/assets', route((req, res) => { const { novel, branch, data } = get(req); const name = required(req.body.name, 'Name your visual asset.'); const url = required(req.body.url, 'An image is required.'); if (!url.startsWith('data:image/') && !url.startsWith('/assets/')) throw Object.assign(new Error('Use a local image or upload a file.'), { status: 400 }); const asset = { id: uid('asset'), name, type: req.body.type || 'Reference', url, entityId: req.body.entityId || null }; data.assets.push(asset); if (asset.entityId) linkAsset(data, asset, asset.entityId); touch(novel); res.status(201).json({ ...snapshot(novel, branch), createdAsset: asset }); }));
app.patch('/api/novels/:id/assets/:assetId', route((req, res) => { const { novel, branch, data } = get(req); const asset = find(data.assets, req.params.assetId, 'Asset'); if (req.body.name !== undefined) asset.name = required(req.body.name, 'Name your visual asset.'); if (req.body.type !== undefined) asset.type = req.body.type; if (req.body.entityId !== undefined) { if (req.body.entityId === asset.entityId) { if (req.body.entityId) find(data.entities, req.body.entityId, 'Entity').avatar = asset.url; } else linkAsset(data, asset, req.body.entityId); } touch(novel); res.json(snapshot(novel, branch)); }));
app.delete('/api/novels/:id/assets/:assetId', route((req, res) => { const { novel, branch, data } = get(req); const asset = find(data.assets, req.params.assetId, 'Asset'); clearAvatar(data, asset); if (asset.type === 'Cover' && novel.cover === asset.url && asset.url !== '/assets/cover.jpg') novel.cover = '/assets/cover.jpg'; data.assets = data.assets.filter(a => a.id !== req.params.assetId); touch(novel); res.json(snapshot(novel, branch)); }));

const cronJobs = cronJobsHandler(store, runDueJobs);
app.get('/api/cron/jobs', cronJobs);
app.post('/api/cron/jobs', cronJobs);
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

if (!serverless) {
  if (process.env.NODE_ENV === 'production') {
    // Hashed build assets are immutable; unhashed public art gets a short cache;
    // the SPA shell always revalidates so a deploy is picked up immediately.
    app.use(express.static(path.join(root, 'public'), { maxAge: '1h' }));
    app.use('/assets', express.static(path.join(root, 'dist/assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(path.join(root, 'dist'), { index: false, maxAge: 0 }));
    app.get('*', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(root, 'dist/index.html')); });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ root, server: { middlewareMode: true, hmr: { server }, host: '0.0.0.0', allowedHosts: true, fs: { deny: ['**/data/**', '**/store.json', '**/store.json.bak', path.resolve(store.file).replace(/\\/g, '/'), `${path.resolve(store.file).replace(/\\/g, '/')}.bak`] } }, appType: 'spa' });
    app.use(vite.middlewares);
  }
}
app.use(safeError);

async function initializePersistence() {
  if (postgresEnabled()) {
    const backend = await createPostgresBackendFromEnv();
    await store.initPostgres(backend);
    if (typeof storage.attachPool === 'function') storage.attachPool(backend.pool);
    log.info('Inkverse AI persistence: PostgreSQL (see docs/DEPLOYMENT.md).');
    return;
  }
  if (storage.provider === 'postgres') throw new Error('PostgreSQL object storage is selected but DATABASE_URL is missing.');
  if (demoMode) log.warn('Inkverse AI is running in Hobby demo mode: seeded stories are temporary and browser-local snapshots are not cloud persistence.');
  else if (serverless) log.warn('Inkverse AI is running without DATABASE_URL; data is ephemeral. Set DATABASE_URL before using this deployment.');
}

/** Always resolves, so the handler can return a controlled 503. */
export const ready = initializePersistence().catch(error => { readyError = error; log.error(`Startup persistence failed: ${error.message}`); });

export async function ensureReady() {
  await ready;
  if (readyError) throw readyError;
  return { app, store, storage };
}

export { app, store, storage, server };
const port = Number(process.env.PORT || 5173);
if (!serverless) {
  await ensureReady();
  jobTimer = startJobs(store);
  let shuttingDown = false;
  const shutdown = async () => { if (shuttingDown) return; shuttingDown = true; await store.flushPostgres().catch(() => {}); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref?.(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  // A restart can overlap with the instance it replaces: the old process still
  // holds the port for a moment, and the new one used to die instantly with
  // EADDRINUSE. Retry briefly (up to ~10s) before giving up, and report the
  // port that was actually bound.
  const maxPortRetries = 20;
  let portRetries = 0;
  server.on('listening', () => {
    const bound = server.address()?.port || port;
    log.info(`Inkverse AI is ready at http://0.0.0.0:${bound}`, { port: bound });
  });
  server.on('error', (error) => {
    if (error?.code === 'EADDRINUSE' && portRetries < maxPortRetries) {
      portRetries += 1;
      if (portRetries === 1) log.warn(`Port ${port} is already in use; retrying for up to ${(maxPortRetries * 500) / 1000}s in case a previous instance is still shutting down.`);
      setTimeout(() => server.listen(port, '0.0.0.0'), 500);
      return;
    }
    log.error(`Could not start the Inkverse AI server: ${error?.message || error}`);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0');
}
