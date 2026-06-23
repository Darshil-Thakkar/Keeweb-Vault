export const SEARCH_MIN_CHARS = 1;
export const SEARCH_MAX_SUGGESTIONS = 8;

export const safeText = (value) => String(value || '').trim();

export const flattenTags = (tags = []) => {
  if (!Array.isArray(tags)) return [];
  return tags
    .map((tag) => {
      if (typeof tag === 'string') return tag;
      if (typeof tag === 'object' && tag) return tag.name || tag.title || '';
      return '';
    })
    .map((item) => safeText(item))
    .filter(Boolean);
};

export const getFolderRefId = (folderRef) => {
  if (!folderRef) return '';
  if (typeof folderRef === 'string' || typeof folderRef === 'number') return String(folderRef).trim();
  if (typeof folderRef === 'object') return String(folderRef?._id || folderRef?.id || '').trim();
  return '';
};

export const clampIndex = (value, max) => {
  if (max <= 0) return -1;
  if (value < 0) return max - 1;
  if (value >= max) return 0;
  return value;
};

const getLevenshteinDistance = (left, right) => {
  const a = String(left || '').toLowerCase();
  const b = String(right || '').toLowerCase();
  if (!a) return b.length;
  if (!b) return a.length;
  const matrix = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) matrix[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) matrix[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[a.length][b.length];
};

const computeSpellingSuggestion = (query, candidateTerms) => {
  const normalizedQuery = safeText(query).toLowerCase();
  if (!normalizedQuery) return '';
  let closest = '';
  let minDistance = Number.POSITIVE_INFINITY;
  candidateTerms.slice(0, 200).forEach((term) => {
    const normalizedTerm = safeText(term).toLowerCase();
    if (!normalizedTerm || normalizedTerm === normalizedQuery) return;
    const distance = getLevenshteinDistance(normalizedQuery, normalizedTerm);
    if (distance < minDistance) {
      minDistance = distance;
      closest = term;
    }
  });
  return minDistance <= 2 ? closest : '';
};

/**
 * Score a single text field against a query.
 * Returns 0 if no match, higher = better.
 * Weight multiplier scales the score to prioritise important fields.
 */
const rankMatch = (value, query, weight = 1) => {
  const text = String(value || '').toLowerCase();
  if (!text || !query) return 0;
  if (text === query) return Math.round(140 * weight);
  if (text.startsWith(query)) return Math.round((120 - Math.min(40, text.length)) * weight);
  const index = text.indexOf(query);
  if (index < 0) return 0;
  return Math.round((80 - Math.min(60, index)) * weight);
};

const RESULT_KIND_PRIORITY = {
  password: 0,
  folder: 1,
  tag: 2,
};

export const runSearchQuery = async (query, currentCorpus, selectedFilters, signal, options = {}) => {
  const normalized = safeText(query).toLowerCase();
  const enforceMinLength = options?.enforceMinLength !== false;
  const selectedColorLc = safeText(options?.selectedColor || '').toLowerCase();
  const hasColorSelection = Boolean(selectedFilters?.color) && Boolean(selectedColorLc);

  if (enforceMinLength && normalized.length < SEARCH_MIN_CHARS && !hasColorSelection) {
    return { suggestions: [], total: 0, typoSuggestion: '', relatedCategories: [] };
  }

  if (!options?.skipDelay) {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(resolve, 140);
      signal?.addEventListener('abort', () => {
        clearTimeout(timeout);
        reject(new DOMException('Search aborted', 'AbortError'));
      }, { once: true });
    });
  }

  const filters = {
    color: Boolean(selectedFilters?.color),
    tag: Boolean(selectedFilters?.tag),
    folder: Boolean(selectedFilters?.folder),
  };
  const hasPasswordOnlyFilter = filters.color || filters.tag || filters.folder;

  const passwordMatches = [];
  for (const item of currentCorpus.passwordItems) {
    let score = 0;

    if (hasPasswordOnlyFilter) {
      // ── Filter-scoped search ──────────────────────────────────────────────
      if (filters.color) {
        if (selectedColorLc) {
          if (item.colorLc !== selectedColorLc) continue;
          score = Math.max(score, 96);
        } else {
          const colorScore = rankMatch(item.colorLc, normalized);
          if (colorScore <= 0) continue;
          score = Math.max(score, colorScore - 6);
        }
      }

      if (filters.tag) {
        const tagScore = item.tagsLc.reduce((best, tag) => Math.max(best, rankMatch(tag, normalized)), 0);
        if (tagScore <= 0) continue;
        score = Math.max(score, tagScore - 4);
      }

      if (filters.folder) {
        const folderScore = item.folderScopeLc.reduce((best, folderPart) => Math.max(best, rankMatch(folderPart, normalized)), 0);
        if (folderScore <= 0) continue;
        score = Math.max(score, folderScore - 6);
      }
    } else if (normalized.length > 0 || !enforceMinLength) {
      const titleScore = rankMatch(item.titleLc, normalized, 1.2);
      const usernameScore = rankMatch(item.usernameLc, normalized, 0.9);
      const folderScore = rankMatch(item.folderTitleLc, normalized, 0.7);
      const tagScore = Array.isArray(item.tagsLc) ? item.tagsLc.reduce((best, tag) => Math.max(best, rankMatch(tag, normalized, 0.8)), 0) : 0;
      score = Math.max(titleScore, usernameScore, folderScore, tagScore);
    }

    if (score <= 0) continue;

    passwordMatches.push({
      id: `password:${item.id}`,
      kind: 'password',
      score,
      primary: item.title || 'Untitled entry',
      secondary: item.isTrash
        ? 'Trash password'
        : (item.usernameLc
          ? item.username || item.folderTitle || 'Password entry'
          : item.folderTitle || 'Password entry'),
      target: {
        pathname: item.isTrash ? '/secure/trash' : (item.isShared ? '/secure/shared' : '/secure/passwords'),
        state: { passwordId: item.id, searchQuery: query },
      },
    });
  }

  const folderMatches = [];
  const tagMatches = [];

  if (!hasPasswordOnlyFilter) {
    for (const item of currentCorpus.folderItems) {
      const score = rankMatch(item.titleLc, normalized);
      if (score <= 0) continue;
      folderMatches.push({
        id: `folder:${item.id}`,
        kind: 'folder',
        score: score + 4,
        primary: item.title,
        secondary: 'Folder',
        target: {
          pathname: item.isShared ? '/secure/shared' : '/secure/folders',
          state: { folderId: item.id },
        },
      });
    }

    for (const item of currentCorpus.tagItems) {
      const score = rankMatch(item.titleLc, normalized);
      if (score <= 0) continue;
      tagMatches.push({
        id: `tag:${item.id}`,
        kind: 'tag',
        score,
        primary: item.title,
        secondary: 'Tag',
        target: {
          pathname: '/secure/tags',
          state: { tagTitle: item.title, tagId: item.id },
        },
      });
    }
  }

  const combined = [...passwordMatches, ...folderMatches, ...tagMatches];
  const uniqueById = new Map();
  combined.forEach((item) => {
    if (!uniqueById.has(item.id)) uniqueById.set(item.id, item);
  });

  const allSuggestions = Array.from(uniqueById.values()).sort((left, right) => {
    const scoreDelta = Number(right?.score || 0) - Number(left?.score || 0);
    if (scoreDelta !== 0) return scoreDelta;
    const kindDelta = (RESULT_KIND_PRIORITY[left.kind] ?? 99) - (RESULT_KIND_PRIORITY[right.kind] ?? 99);
    if (kindDelta !== 0) return kindDelta;
    return String(left.primary || '').localeCompare(String(right.primary || ''));
  });

  const breakdown = {
    password: passwordMatches.length,
    folder: folderMatches.length,
    tag: tagMatches.length,
  };
  const typoSuggestion = allSuggestions.length
    ? ''
    : computeSpellingSuggestion(normalized, [
      ...currentCorpus.passwordItems.map((item) => item.title),
      ...(hasPasswordOnlyFilter ? [] : currentCorpus.folderItems.map((item) => item.title)),
      ...(hasPasswordOnlyFilter ? [] : currentCorpus.tagItems.map((item) => item.title)),
    ]);

  const relatedCategories = hasPasswordOnlyFilter
    ? [{ key: 'passwords', label: 'Passwords', route: '/secure/passwords' }]
    : [
      { key: 'passwords', label: 'Passwords', route: '/secure/passwords' },
      { key: 'folders', label: 'Folders', route: '/secure/folders' },
      { key: 'tags', label: 'Tags', route: '/secure/tags' },
    ];

  return {
    suggestions: allSuggestions.slice(0, SEARCH_MAX_SUGGESTIONS),
    total: allSuggestions.length,
    typoSuggestion,
    relatedCategories,
    breakdown,
  };
};