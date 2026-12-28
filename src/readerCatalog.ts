export function parseReaderCatalog<T>(value: unknown): { items: T[]; total: number } {
  if (!value || typeof value !== 'object') throw new Error('The story catalog returned an invalid response.');
  const result = value as Record<string, unknown>;
  if (!Array.isArray(result.items) || typeof result.total !== 'number' || !Number.isFinite(result.total) || result.total < 0) {
    throw new Error('The story catalog returned an invalid response.');
  }
  return { items: result.items as T[], total: result.total };
}
