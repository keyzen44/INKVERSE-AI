export function forkData(data, chapter) {
  const fork = structuredClone(data);
  if (chapter > 0) {
    fork.chapters = fork.chapters.filter(c => c.number <= chapter);
    fork.timeline = fork.timeline.filter(e => e.chapter <= chapter);
    fork.memory = fork.memory.filter(m => !m.chapter || m.chapter <= chapter);
    for (const entity of fork.entities.filter(e => e.type === 'Character')) {
      const history = (entity.stateHistory || []).filter(s => s.chapter <= chapter).sort((a, b) => a.chapter - b.chapter);
      const latest = history.at(-1);
      if (latest && (!entity.state?.chapter || entity.state.chapter > chapter)) entity.state = { ...entity.state, ...latest };
      else if (entity.state?.chapter > chapter) entity.state.chapter = chapter;
      entity.stateHistory = history;
    }
    for (const secret of fork.secrets) {
      const actual = secret.actualChapter;
      if (actual && actual > chapter) secret.actualChapter = null;
      for (const [id, at] of Object.entries(secret.revealedAt || {})) if (at > chapter) { if (secret.knowledge[id] === 'Knows') secret.knowledge[id] = 'Does not know'; delete secret.revealedAt[id]; }
      if (actual && actual > chapter) for (const [id, status] of Object.entries(secret.knowledge)) if (status === 'Knows' && !secret.revealedAt?.[id]) secret.knowledge[id] = 'Does not know';
    }
  }
  fork.chats = {};
  return fork;
}
