import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSeed } from './seed.js';
import { initializePositions } from './graph.js';
import { seedOriginals } from './originals/index.js';
import { migrateLegacyJournal } from './journal-crypto.js';

export class Store {
  constructor(file = process.env.INKVERSE_DATA_FILE || (process.env.VERCEL ? path.join(os.tmpdir(), 'inkverse', 'store.json') : path.resolve('data/store.json')), options = {}) {
    this.file = file;
    this.postgres = options.postgres || null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; this.data = { novels: [makeSeed()] }; this.save(); }
    if (this.migrateData()) { const journalMigrated = this.journalMigrated; this.backup(); this.save(); if (journalMigrated) this.scrubJournalBackup(); }
    if (options.originals !== false) this.originalsResult = seedOriginals(this.data);
    if (this.originalsResult?.added.length || this.originalsResult?.updated.length || this.originalsResult?.authorAdded) this.save();
  }

  /** Idempotent additive schema migrations (v1 -> v2 -> v3). Returns true when anything changed. */
  migrateData() {
    let migrated = false;
    this.journalMigrated = false;
    const schema = this.data.schemaVersion || 1;
    if (schema < 2) { this.data.schemaVersion = 2; migrated = true; }
    if (schema < 3) { this.data.schemaVersion = 3; migrated = true; }
    if (schema < 4) { this.data.schemaVersion = 4; migrated = true; }
    if (schema < 5) { this.data.schemaVersion = 5; migrated = true; }
    if (schema < 6) { this.data.schemaVersion = 6; migrated = true; }
    if (schema < 7) { this.data.schemaVersion = 7; migrated = true; }
    if (schema < 8) { this.data.schemaVersion = 8; migrated = true; }
    if (schema < 9) { this.data.schemaVersion = 9; migrated = true; }
    if (schema < 10) { this.data.schemaVersion = 10; migrated = true; }
    if (schema < 11) { this.data.schemaVersion = 11; migrated = true; }
    for (const key of ['accounts', 'sessions', 'passwordResets', 'emailVerifications', 'files', 'journals', 'reading', 'readingHistory', 'mangaReading', 'community', 'notifications', 'collections', 'storyShares', 'activity', 'trash', 'modelUploads']) if (!Array.isArray(this.data[key])) { this.data[key] = []; migrated = true; }
    for (const entry of this.data.journals) if (migrateLegacyJournal(entry, this.file)) { migrated = true; this.journalMigrated = true; }
    if (!this.data.aiUsage || typeof this.data.aiUsage !== 'object' || Array.isArray(this.data.aiUsage)) { this.data.aiUsage = {}; migrated = true; }
    if (!this.data.aiSettings || typeof this.data.aiSettings !== 'object' || Array.isArray(this.data.aiSettings)) { this.data.aiSettings = {}; migrated = true; }
    if (!this.data.aiUsageByUser || typeof this.data.aiUsageByUser !== 'object' || Array.isArray(this.data.aiUsageByUser)) { this.data.aiUsageByUser = {}; migrated = true; }
    if (!this.data.companion || typeof this.data.companion !== 'object' || Array.isArray(this.data.companion)) { this.data.companion = {}; migrated = true; }
    if (!this.data.imageSettings || typeof this.data.imageSettings !== 'object' || Array.isArray(this.data.imageSettings)) { this.data.imageSettings = {}; migrated = true; }
    if (!Array.isArray(this.data.imageJobs)) { this.data.imageJobs = []; migrated = true; }
    for (const novel of this.data.novels || []) {
      if (!novel.publication) { novel.publication = { visibility: 'private', chapters: {}, warnings: [] }; migrated = true; }
      for (const key of ['memories', 'consistencyIssues', 'plotVersions', 'worlds3d', 'scenes3d', 'characterDesigns', 'characterLocks', 'rooms', 'imageAssets']) if (!Array.isArray(novel[key])) { novel[key] = []; migrated = true; }
      for (const key of ['aiHistory']) if (!Array.isArray(novel[key])) { novel[key] = []; migrated = true; }
      for (const branch of novel.branches || []) if (branch.data?.entities) {
        migrated = initializePositions(branch.data) || migrated;
        if (!Array.isArray(branch.data.mangaProjects)) { branch.data.mangaProjects = []; migrated = true; }
        for (const project of branch.data.mangaProjects) {
          if (!project.publication || typeof project.publication !== 'object') { project.publication = { published: false, publishedAt: null, synopsis: '' }; migrated = true; }
          if (!project.readingDirection) { project.readingDirection = project.layout === 'webtoon' ? 'vertical' : 'rtl'; migrated = true; }
        }
        for (const chapter of branch.data.chapters || []) {
          if (!chapter.revision) { chapter.revision = 1; migrated = true; }
          if (!chapter.versions) { chapter.versions = []; migrated = true; }
          if (!chapter.scenes) { chapter.scenes = []; migrated = true; }
        }
      }
    }
    return migrated;
  }

  /**
   * Attach a PostgreSQL backend (server/postgres.js). Loads the remote
   * document when present (it is the source of truth across restarts and
   * replicas), otherwise uploads the current document. Subsequent save()
   * calls schedule debounced upserts; the JSON file is still written as a
   * local mirror/backup.
   */
  async initPostgres(backend) {
    this.postgres = backend;
    const remote = await backend.init();
    if (remote && Array.isArray(remote.novels)) {
      this.data = remote;
      if (this.migrateData()) this.save();
      this.originalsResult = seedOriginals(this.data);
      if (this.originalsResult?.added.length || this.originalsResult?.updated.length || this.originalsResult?.authorAdded) await backend.saveNow(this.data);
    } else {
      await backend.saveNow(this.data);
    }
    return this;
  }

  async flushPostgres() { await this.postgres?.flush(); }
  async closePostgres() { await this.postgres?.close(); }

  backup() { if (fs.existsSync(this.file)) { const temporary = `${this.file}.bak.tmp`; fs.copyFileSync(this.file, temporary); fs.renameSync(temporary, `${this.file}.bak`); } }
  /** Remove matching journal entries from the pre-change backup as well. */
  purgeJournalBackup(predicate) {
    const file = `${this.file}.bak`;
    if (!fs.existsSync(file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(data.journals)) return;
      const kept = data.journals.filter(entry => !predicate(entry));
      if (kept.length === data.journals.length) return;
      data.journals = kept;
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
    } catch { /* a malformed backup is not a reason to fail the live deletion */ }
  }
  /** Apply a redaction/migration to the pre-change backup document. */
  purgeBackup(mutator) {
    const file = `${this.file}.bak`;
    if (!fs.existsSync(file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || typeof data !== 'object') return;
      mutator(data);
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
    } catch { /* a malformed backup is not a reason to fail the live deletion */ }
  }
  /** A pre-migration backup must not preserve plaintext journal content. */
  scrubJournalBackup() {
    const file = `${this.file}.bak`;
    if (!fs.existsSync(file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(data.journals)) return;
      for (const entry of data.journals) migrateLegacyJournal(entry, this.file);
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
    } catch { try { fs.unlinkSync(file); } catch { /* best effort */ } }
  }
  save() {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2));
    fs.renameSync(temporary, this.file);
    if (this.postgres) this.postgres.scheduleSave(this.data);
  }
  novel(id) { const novel = this.data.novels.find(n => n.id === id); if (!novel) throw Object.assign(new Error('Story not found.'), { status: 404 }); return novel; }
  branch(novel, id) { const branch = novel.branches.find(b => b.id === (id || novel.activeBranchId || novel.mainBranchId)); if (!branch) throw Object.assign(new Error('Branch not found.'), { status: 404 }); return branch; }
}
