import fs from 'node:fs';
import path from 'node:path';
import { makeSeed } from './seed.js';
import { initializePositions } from './graph.js';
import { seedOriginals } from './originals/index.js';

export class Store {
  constructor(file = process.env.INKVERSE_DATA_FILE || path.resolve('data/store.json'), options = {}) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; this.data = { novels: [makeSeed()] }; this.save(); }
    let migrated = false;
    const schema = this.data.schemaVersion || 1;
    if (schema < 2) { this.data.schemaVersion = 2; migrated = true; }
    for (const key of ['accounts', 'sessions', 'passwordResets', 'journals', 'reading', 'community', 'notifications']) if (!Array.isArray(this.data[key])) { this.data[key] = []; migrated = true; }
    for (const novel of this.data.novels || []) { if (!novel.publication) { novel.publication = { visibility: 'private', chapters: {}, warnings: [] }; migrated = true; } for (const branch of novel.branches || []) if (branch.data?.entities) { migrated = initializePositions(branch.data) || migrated; for (const chapter of branch.data.chapters || []) { if (!chapter.revision) { chapter.revision = 1; migrated = true; } if (!chapter.versions) { chapter.versions = []; migrated = true; } if (!chapter.scenes) { chapter.scenes = []; migrated = true; } } } }
    if (migrated) { this.backup(); this.save(); }
    if (options.originals !== false) this.originalsResult = seedOriginals(this.data);
    if (this.originalsResult?.added.length || this.originalsResult?.updated.length || this.originalsResult?.authorAdded) this.save();
  }
  backup() { if (fs.existsSync(this.file)) { const temporary = `${this.file}.bak.tmp`; fs.copyFileSync(this.file, temporary); fs.renameSync(temporary, `${this.file}.bak`); } }
  save() {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2));
    fs.renameSync(temporary, this.file);
  }
  novel(id) { const novel = this.data.novels.find(n => n.id === id); if (!novel) throw Object.assign(new Error('Story not found.'), { status: 404 }); return novel; }
  branch(novel, id) { const branch = novel.branches.find(b => b.id === (id || novel.activeBranchId || novel.mainBranchId)); if (!branch) throw Object.assign(new Error('Branch not found.'), { status: 404 }); return branch; }
}
