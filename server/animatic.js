/*
 * F2 — Manga-to-anime animatic preview.
 *
 * Builds a timed playback PLAN from a manga project's panels: each panel
 * gets a screen duration (from its speech), a camera move (Ken Burns-style
 * pan/zoom derived from the panel's recorded camera), dialogue cues with
 * in-panel timings, and the transition into the next panel (from the
 * linked 3D scene's transition, else the project's animatic settings).
 *
 * This is an animatic — staged stills with camera moves for timing and
 * staging review. It is NOT full animation and renders no video file;
 * the frontend player performs the moves live in the browser.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const TRANSITIONS = ['cut', 'fade', 'dissolve', 'wipe'];

function cameraMotion(cameraText) {
  const cam = String(cameraText || '').toLowerCase();
  if (/extreme\s+close/.test(cam)) return { type: 'zoom-in', from: { scale: 1.12, tx: 0, ty: 0 }, to: { scale: 1.34, tx: 0, ty: 0 } };
  if (/close/.test(cam)) return { type: 'zoom-in', from: { scale: 1, tx: 0, ty: 0 }, to: { scale: 1.18, tx: 0, ty: 0 } };
  if (/wide|establishing|long shot/.test(cam)) return { type: 'zoom-out', from: { scale: 1.16, tx: 0, ty: 0 }, to: { scale: 1, tx: 0, ty: 0 } };
  if (/over.*shoulder|ots/.test(cam)) return { type: 'pan-left', from: { scale: 1.12, tx: 3, ty: 0 }, to: { scale: 1.12, tx: -3, ty: 0 } };
  if (/high/.test(cam)) return { type: 'tilt-down', from: { scale: 1.1, tx: 0, ty: -3 }, to: { scale: 1.1, tx: 0, ty: 3 } };
  if (/low/.test(cam)) return { type: 'tilt-up', from: { scale: 1.1, tx: 0, ty: 3 }, to: { scale: 1.1, tx: 0, ty: -3 } };
  if (/two-shot|two shot/.test(cam)) return { type: 'pan-right', from: { scale: 1.08, tx: -3, ty: 0 }, to: { scale: 1.08, tx: 3, ty: 0 } };
  return { type: 'drift', from: { scale: 1.04, tx: -1.5, ty: 0 }, to: { scale: 1.08, tx: 1.5, ty: 0 } };
}

function speechSeconds(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.min(6, Math.max(0.9, words * 0.36 + 0.6));
}

export function buildAnimaticPlan(project, settings = {}, linkedScene = null) {
  const defaultTransition = TRANSITIONS.includes(settings.defaultTransition) ? settings.defaultTransition : 'fade';
  const sceneTransition = linkedScene && TRANSITIONS.includes(linkedScene.transition) ? linkedScene.transition : null;
  const panels = [...(project.panels || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  let cursor = 0;
  const steps = panels.map((panel, index) => {
    const cues = [];
    let offset = 0.35;
    for (const line of panel.speech || []) {
      const dur = speechSeconds(line.text);
      cues.push({ speaker: line.speaker || 'Unknown', text: line.text || '', start: Math.round(offset * 100) / 100, end: Math.round((offset + dur) * 100) / 100 });
      offset += dur + 0.25;
    }
    const speechTotal = cues.length ? cues[cues.length - 1].end + 0.4 : 0;
    const duration = Math.round(Math.min(10, Math.max(2.6, speechTotal)) * 100) / 100;
    const step = {
      panelId: panel.id,
      order: panel.order ?? index + 1,
      image: panel.image || '',
      hasImage: Boolean(panel.image),
      description: panel.description || '',
      camera: panel.camera || '',
      motion: cameraMotion(panel.camera),
      duration,
      startAt: Math.round(cursor * 100) / 100,
      transitionIn: index === 0 ? 'cut' : (sceneTransition || defaultTransition),
      dialogue: cues,
      characters: (panel.characters || []).map(c => c.name).filter(Boolean),
    };
    cursor += duration;
    return step;
  });
  return {
    projectId: project.id,
    title: project.title || 'Untitled storyboard',
    layout: project.layout || 'page',
    style: project.style || '',
    linkedScene: linkedScene ? { id: linkedScene.id, name: linkedScene.name, transition: linkedScene.transition || null } : null,
    music: settings.musicLabel
      ? { label: settings.musicLabel, slotOnly: true, note: 'Music slot label only — no audio is attached or played by the animatic planner.' }
      : { label: null, slotOnly: true, note: 'No music track set. Add a music slot label in animatic settings; playback stays silent.' },
    steps,
    totalDuration: Math.round(cursor * 100) / 100,
    generatedAt: nowIso(),
    kind: 'animatic-plan',
    honesty: 'Animatic preview: staged panel stills with camera moves and timed dialogue. Not full animation; no video file is rendered.',
  };
}

export function attachAnimatic(app, store) {
  const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.query.branchId || req.body?.branchId) }; };
  const touch = novel => { novel.updated = nowIso(); store.save(); };
  const ensure = novel => { novel.animaticSettings ||= { defaultTransition: 'fade', musicLabel: '', speed: 1 }; novel.scenes3d ||= []; return novel; };
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const findProject = (branch, id) => {
    const project = (branch.data.mangaProjects || []).find(p => p.id === id);
    if (!project) throw fail(404, 'Manga project not found in this branch.');
    return project;
  };

  app.get('/api/novels/:id/animatic/settings', route((req, res) => {
    const { novel } = branchOf(store, req);
    res.json({ settings: ensure(novel).animaticSettings });
  }));

  app.patch('/api/novels/:id/animatic/settings', route((req, res) => {
    const { novel } = branchOf(store, req);
    const settings = ensure(novel).animaticSettings;
    if (req.body.defaultTransition !== undefined) settings.defaultTransition = req.body.defaultTransition;
    if (req.body.musicLabel !== undefined) settings.musicLabel = req.body.musicLabel;
    if (req.body.speed !== undefined) settings.speed = req.body.speed;
    settings.updatedAt = nowIso();
    touch(novel);
    res.json({ settings });
  }));

  app.get('/api/novels/:id/animatic/:projectId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const settings = ensure(novel).animaticSettings;
    const project = findProject(branch, req.params.projectId);
    const linkedScene = project.sceneId ? (novel.scenes3d || []).find(s => s.id === project.sceneId) || null : null;
    res.json({ plan: buildAnimaticPlan(project, settings, linkedScene) });
  }));

  void uid;
}
