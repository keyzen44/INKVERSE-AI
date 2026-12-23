import fs from 'node:fs';
import path from 'node:path';
import { makeSeed } from './seed.js';

export class Store {
  constructor(file = process.env.INKVERSE_DATA_FILE || path.resolve('data/store.json')) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; this.data = { novels: [makeSeed()] }; this.save(); }
  }
  save() {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2));
    fs.renameSync(temporary, this.file);
  }
  novel(id) { const novel = this.data.novels.find(n => n.id === id); if (!novel) throw Object.assign(new Error('Story not found.'), { status: 404 }); return novel; }
  branch(novel, id) { const branch = novel.branches.find(b => b.id === (id || novel.activeBranchId || novel.mainBranchId)); if (!branch) throw Object.assign(new Error('Branch not found.'), { status: 404 }); return branch; }
}
