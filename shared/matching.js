// Keyword matching and job facts (experience, fresher roles, relevance) shared by the server, the GitHub Pages
// job snapshot, the page and the tests.

const EXCLUDED_WORDS = ['senior', 'lead', 'leader', 'principal', 'architect', 'manager', 'head', 'director', 'chief', 'vp', 'president', 'expert'];

/**
 * Lower-cases and unifies spelling variants, so "Front-End" = "frontend", "Node.js" = "nodejs" = "node",
 * ".NET" = "Dot Net" = "dotnet", "Jr." = "junior" and "Sr." = "senior". "Next.js" and "Express.js" become
 * "nextjs" and "expressjs", so the plain words "next" and "express" in a description do not count.
 */
export function normalizeTitle(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(next|nest|express) js\b/g, '$1js')
    .replace(/\b(react|node|vue|angular|nuxt)js\b/g, '$1')
    .replace(/\bjs\b/g, ' ')
    .replace(/\b(front|back) end\b/g, '$1end')
    .replace(/\bfull stack\b/g, 'fullstack')
    .replace(/\bdot net\b|\bnet\b/g, 'dotnet')
    .replace(/\bjr\b/g, 'junior')
    .replace(/\bsr\b/g, 'senior')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whole-word phrase match (plural allowed), so "test" does not match "latest". */
function containsPhrase(normalizedText, keyword) {
  const phrase = normalizeTitle(keyword);
  return phrase !== '' && new RegExp(`\\b${phrase}s?\\b`).test(normalizedText);
}

/** True for senior roles, and for titles containing one of the caller's own `exclude` words. */
export function isExcludedTitle(title, exclude = []) {
  const normalized = normalizeTitle(title);
  return [...EXCLUDED_WORDS, ...exclude].some((word) => containsPhrase(normalized, word));
}

/** Returns the keywords found in the title, or [] when the role is too senior or has an excluded word. */
export function matchKeywords(title, keywords, exclude = []) {
  if (isExcludedTitle(title, exclude)) return [];
  const normalized = normalizeTitle(title);
  return keywords.filter((keyword) => containsPhrase(normalized, keyword));
}

/**
 * Matches a job against the keywords: its title first, then, with `searchDescription`, its description
 * (`job.text`, or `job.description` on the server). A description must mention two different keywords
 * (one when only one is given), because one word such as "testing" turns up in most developer postings too;
 * "test" and "testing" are the same keyword for this.
 * Returns { matchedKeywords, matchedIn } or null.
 */
export function matchJob(job, keywords, { exclude = [], searchDescription = false } = {}) {
  if (isExcludedTitle(job.title, exclude)) return null;
  const inTitle = matchKeywords(job.title, keywords);
  if (inTitle.length > 0) return { matchedKeywords: inTitle, matchedIn: 'title' };
  const text = searchDescription ? normalizeTitle(job.text ?? job.description ?? '') : '';
  const inText = text ? keywords.filter((keyword) => containsPhrase(text, keyword)) : [];
  const different = new Set(inText.map(stem)).size;
  return different > 0 && different >= Math.min(2, new Set(keywords.map(stem)).size)
    ? { matchedKeywords: inText, matchedIn: 'description' }
    : null;
}

/** "test", "tester" and "testing", or "web developer" and "web development", count as one keyword. */
function stem(keyword) {
  return normalizeTitle(keyword).split(' ').map((word) => word.replace(/(?:ing|ers?|ment|s)$/, '')).join(' ');
}

// ---------------------------------------------------------------------------
// Experience required

const NUMBER = String.raw`(?<![\d.])(\d{1,2}(?:\.\d)?)(?![\d.])`;
// "2", "2+", "0-1", "1 - 3", "2–5", "3 to 5", followed by an optional unit.
const RANGE = new RegExp(String.raw`${NUMBER}\s*\+?\s*(?:(?:-|–|—|to)\s*${NUMBER}\s*\+?\s*)?(years?|yrs?|months?|mos?)?\b`, 'gi');
const FRESHER_WORDS = /\b(?:fresher|freshers|trainee|trainees|intern|interns|internship|internships|entry level|recent graduates?|recent pass ?outs?|pass ?outs?|no experience)\b/i;
const INTERNSHIP_WORDS = /\b(?:intern|interns|internship|internships)\b/i;
const FRESHERS_WELCOME = /\bfreshers?\b[^.\n]{0,20}\b(?:can|may|are|also)\b[^.\n]{0,12}\b(?:apply|welcome|eligible|considered)|\b(?:open to|welcome|including|for)\s+freshers\b|\bexperience\s*(?:required)?\s*[:\-–]\s*(?:fresher|freshers|nil|none|not required)\b/i;
const COMPANY_HISTORY = /\b(?:our|company|firm|organi[sz]ation|established|founded|since|decades?|industry)\b/i;

/** Every "2-4 years", "6 months" or "3+" in the text, as { min, max } in years. Plain numbers need `unitless`. */
function ranges(text, unitless) {
  const found = [];
  for (const match of String(text ?? '').matchAll(RANGE)) {
    const [, low, high, unit] = match;
    if (!unit && !unitless) continue;
    const scale = /^mo/i.test(unit ?? '') ? 1 / 12 : 1;
    const min = Math.round(Number(low) * scale * 10) / 10;
    const max = high === undefined ? null : Math.round(Number(high) * scale * 10) / 10;
    if (min > 30 || (max !== null && (max > 30 || max < min))) continue;
    found.push({ min, max, index: match.index, length: match[0].length });
  }
  return found;
}

/** "3+ Years" -> { min: 3, max: null }. For the experience field of a posting, where a unit is often left out. */
export function parseExperience(text) {
  const value = String(text ?? '').trim();
  if (!value || /^not\s+(?:specified|mentioned|disclosed)|^n\/?a$/i.test(value)) return null;
  const found = ranges(value, true)[0];
  if (found) return { min: found.min, max: found.max };
  return FRESHER_WORDS.test(value) ? { min: 0, max: 0 } : null;
}

/** Experience stated in a title: "Java Developer (5+ years)", "QA Engineer - 3-5 Yrs", "Trainee (Fresher)". */
function titleExperience(title) {
  const found = ranges(title, false)[0];
  if (found) return { min: found.min, max: found.max };
  return FRESHER_WORDS.test(title) ? { min: 0, max: 0 } : null;
}

/** Experience asked for in a job description: the first "2–3 years of experience" or "Experience: 1-3 Years". */
function descriptionExperience(description) {
  const text = String(description ?? '');
  if (!text) return null;
  if (FRESHERS_WELCOME.test(text)) return { min: 0, max: null };
  const labelled = text.match(/\bexperience\s*(?:required|needed)?\s*[:\-–]\s*([^\n.;]{1,40})/i);
  const fromLabel = labelled ? ranges(labelled[1], true)[0] : null;
  if (fromLabel) return { min: fromLabel.min, max: fromLabel.max };
  for (const found of ranges(text, false)) {
    const before = text.slice(Math.max(0, found.index - 40), found.index);
    const after = text.slice(found.index + found.length, found.index + found.length + 40);
    // "a company with 15 years of experience" is about the company, not the candidate.
    if (COMPANY_HISTORY.test(before) || found.min >= 10) continue;
    if (/\b(?:experience|exp|experienced)\b/i.test(`${before} ${after}`)) return { min: found.min, max: found.max };
  }
  return null;
}

/** "0–1 years", "3+ years", "6+ months", "Fresher". */
export function formatExperience({ min, max }) {
  if (min === 0 && (max === null || max === 0)) return 'Fresher';
  if (max !== null && max > min) return `${min}–${max} years`;
  if (min < 1) return `${Math.round(min * 12)}+ months`;
  return `${min}+ ${min === 1 ? 'year' : 'years'}`;
}

/**
 * Facts the page filters and sorts on, from the title, the posting's experience field and its description:
 * minExperience (years, or null when the posting does not say), a readable experience, and whether the role
 * is open to freshers or is an internship.
 */
export function jobFacts(job) {
  const field = String(job.experience ?? '').trim();
  // Only the raw description has the punctuation of "2–3 years"; the snapshot's normalized `text` is not used.
  const stated = titleExperience(job.title) ?? parseExperience(field) ?? descriptionExperience(job.description);
  let label = stated ? formatExperience(stated) : '';
  if (!label && field && !/^not\s+(?:specified|mentioned|disclosed)/i.test(field)) label = field;
  const fresher = FRESHER_WORDS.test(`${job.title} ${job.experience ?? ''}`)
    || stated?.min === 0
    || FRESHERS_WELCOME.test(job.description ?? '');
  return {
    minExperience: stated ? stated.min : null,
    experience: label,
    fresher,
    internship: INTERNSHIP_WORDS.test(job.title),
  };
}

/** True when the job asks for no more than `maxYears` of experience, or does not say. */
export function withinExperience(job, maxYears) {
  return maxYears === null || maxYears === undefined || job.minExperience === null || job.minExperience === undefined
    || job.minExperience <= maxYears;
}

/** Days since the job was posted, or null when the posting has no date. */
export function ageInDays(job, today = new Date().toISOString().slice(0, 10)) {
  const days = (Date.parse(today) - Date.parse(job.postedDate)) / 86400000;
  return Number.isFinite(days) ? Math.max(0, Math.round(days)) : null;
}

/** Higher is a better match: a keyword in the title, open to freshers, a recruiter address, recently posted. */
export function relevance(job, today = new Date().toISOString().slice(0, 10)) {
  let score = job.matchedIn === 'description' ? 0 : 100;
  score += Math.min(job.matchedKeywords?.length ?? 0, 3) * 5;
  if (job.fresher) score += 20;
  if (job.email) score += 10;
  if (job.minExperience !== null && job.minExperience !== undefined && job.minExperience <= 1) score += 5;
  const days = ageInDays(job, today);
  if (days !== null) {
    if (days <= 3) score += 6;
    else if (days <= 7) score += 3;
    // Some parks keep postings open for a year; old ones are usually filled.
    else if (days > 90) score -= 15;
  }
  return score;
}
