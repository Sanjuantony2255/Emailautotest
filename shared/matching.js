// Keyword matching shared by the server, the GitHub Pages job snapshot and the tests.

const EXCLUDED_WORDS = ['senior', 'sr', 'lead', 'leader', 'principal', 'architect', 'manager'];

/** Lower-cases and unifies spelling variants: "Front-End" = "frontend", "Node.js" = "nodejs" = "node". */
export function normalizeTitle(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(react|node|next|vue|express|angular)js\b/g, '$1')
    .replace(/\bjs\b/g, ' ')
    .replace(/\b(front|back) end\b/g, '$1end')
    .replace(/\bfull stack\b/g, 'fullstack')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whole-word phrase match (plural allowed), so "test" does not match "latest". */
function containsPhrase(normalizedTitle, keyword) {
  const phrase = normalizeTitle(keyword);
  return phrase !== '' && new RegExp(`\\b${phrase}s?\\b`).test(normalizedTitle);
}

export function isExcludedTitle(title) {
  const normalized = normalizeTitle(title);
  return EXCLUDED_WORDS.some((word) => containsPhrase(normalized, word));
}

/** Returns the keywords found in the title, or [] when the role is too senior. */
export function matchKeywords(title, keywords) {
  if (isExcludedTitle(title)) return [];
  const normalized = normalizeTitle(title);
  return keywords.filter((keyword) => containsPhrase(normalized, keyword));
}
