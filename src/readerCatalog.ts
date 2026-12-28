/*
 * Runtime validation for reader API payloads.
 *
 * TypeScript types disappear at runtime, so a successful HTTP response with
 * missing or malformed fields used to reach React and crash on `.map`/`.slice`.
 * These parsers keep that failure inside the page's normal error/retry state
 * instead of turning it into a blank screen or a misleading empty library.
 */

const CATALOG_ERROR = 'The story catalog returned an invalid response.';
const DISCOVERY_ERROR = 'The reader universe returned an invalid response.';
const FOLLOWING_ERROR = 'The following feed returned an invalid response.';

const isRecord = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
const invalid = (message: string): never => { throw new Error(message); };

export const isReaderStory = (value: unknown): boolean => isRecord(value)
  && typeof value.id === 'string'
  && value.id.length > 0
  && typeof value.title === 'string'
  && value.title.length > 0;

const storyArray = <T>(value: unknown, field: string, message: string): T[] => {
  if (!Array.isArray(value) || !value.every(isReaderStory)) return invalid(`${message} "${field}" is not a valid story list.`);
  return value as T[];
};

export interface ReaderCatalogPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Validate the `GET /api/reader` envelope. `page`/`limit` are optional for
 * compatibility with older servers; when present they must be usable by the
 * pagination controls.
 */
export function parseReaderCatalog<T>(value: unknown): ReaderCatalogPage<T> {
  if (!isRecord(value)) return invalid(CATALOG_ERROR);
  if (!Array.isArray(value.items) || !value.items.every(isReaderStory)) return invalid(CATALOG_ERROR);
  if (!isCount(value.total)) return invalid(CATALOG_ERROR);
  const page = value.page === undefined ? 1 : value.page;
  const limit = value.limit === undefined ? 12 : value.limit;
  if (!isCount(page) || page < 1 || !isCount(limit) || limit < 1 || limit > 100) return invalid(CATALOG_ERROR);
  if (value.items.length > limit) return invalid(CATALOG_ERROR);
  return { items: value.items as T[], total: value.total, page, limit };
}

export interface ReaderAuthor<T> {
  id: string | null;
  name: string;
  bio?: string;
  followers: number;
  stories: number;
  likes: number;
  readers?: number;
  novels: T[];
}

export interface ReaderDiscovery<T> {
  total: number;
  featured: T[];
  trending: T[];
  recent: T[];
  categories: { name: string; count: number }[];
  popularAuthors: ReaderAuthor<T>[];
  recommendations: T[];
}

export function parseReaderDiscovery<T>(value: unknown): ReaderDiscovery<T> {
  if (!isRecord(value) || !isCount(value.total)) return invalid(DISCOVERY_ERROR);
  if (!Array.isArray(value.categories) || !value.categories.every(category => isRecord(category) && typeof category.name === 'string' && category.name.length > 0 && isCount(category.count))) return invalid(DISCOVERY_ERROR);
  if (!Array.isArray(value.popularAuthors) || !value.popularAuthors.every(author => isRecord(author)
    && (author.id === null || typeof author.id === 'string')
    && typeof author.name === 'string'
    && author.name.length > 0
    && isCount(author.followers)
    && isCount(author.stories)
    && isCount(author.likes)
    && Array.isArray(author.novels)
    && author.novels.every(isReaderStory))) return invalid(DISCOVERY_ERROR);
  return {
    total: value.total,
    featured: storyArray<T>(value.featured, 'featured', DISCOVERY_ERROR),
    trending: storyArray<T>(value.trending, 'trending', DISCOVERY_ERROR),
    recent: storyArray<T>(value.recent, 'recent', DISCOVERY_ERROR),
    categories: value.categories,
    popularAuthors: value.popularAuthors,
    recommendations: storyArray<T>(value.recommendations, 'recommendations', DISCOVERY_ERROR),
  };
}

export interface ReaderFollowing<T> {
  following: number;
  authors: { id: string; name: string; bio?: string; followers: number; novels: T[] }[];
  feed: T[];
}

export function parseReaderFollowing<T>(value: unknown): ReaderFollowing<T> {
  if (!isRecord(value) || !isCount(value.following)) return invalid(FOLLOWING_ERROR);
  if (!Array.isArray(value.authors) || !value.authors.every(author => isRecord(author)
    && typeof author.id === 'string'
    && typeof author.name === 'string'
    && author.name.length > 0
    && isCount(author.followers)
    && Array.isArray(author.novels)
    && author.novels.every(isReaderStory))) return invalid(FOLLOWING_ERROR);
  return {
    following: value.following,
    authors: value.authors,
    feed: storyArray<T>(value.feed, 'feed', FOLLOWING_ERROR),
  };
}
