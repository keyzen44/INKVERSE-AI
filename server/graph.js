const seedPositions = {
  kael: [365, 160], lyra: [175, 108], aldric: [560, 95], mira: [680, 205], crown: [580, 255], citadel: [355, 295], blackwood: [100, 245], fall: [365, 55], oath: [220, 255], order: [100, 55], rule: [680, 65], thread: [720, 285],
};
const valid = value => typeof value === 'number' && Number.isFinite(value);
export function defaultPosition(entity, index = 0) {
  if (valid(entity.defaultX) && valid(entity.defaultY)) return { x: entity.defaultX, y: entity.defaultY };
  const seeded = seedPositions[entity.id];
  if (seeded) return { x: seeded[0], y: seeded[1] };
  if (valid(entity.x) && valid(entity.y)) return { x: entity.x, y: entity.y };
  return { x: 100 + (index * 97) % 580, y: 65 + (index * 71) % 245 };
}
export function initializePositions(data) {
  let changed = false;
  data.entities.forEach((entity, index) => { if (!valid(entity.defaultX) || !valid(entity.defaultY)) { const position = defaultPosition(entity, index); entity.defaultX = position.x; entity.defaultY = position.y; changed = true; } if (!valid(entity.x) || !valid(entity.y)) { entity.x = entity.defaultX; entity.y = entity.defaultY; changed = true; } });
  return changed;
}
export function resetPositions(data) {
  initializePositions(data);
  for (const entity of data.entities) { const position = defaultPosition(entity); entity.x = position.x; entity.y = position.y; }
}
