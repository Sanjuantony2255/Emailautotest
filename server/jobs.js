import { matchKeywords, normalizeTitle } from '../shared/matching.js';

const INFOPARK_URL = 'https://infopark.in/companies-job';
const TECHNOPARK_URL = 'https://technopark.in';
const CONCURRENCY = 6;
const CACHE_MS = 10 * 60 * 1000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

async function fetchText(url, accept = 'text/html') {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; job-search)', Accept: accept },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
      return await response.text();
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
}

async function mapLimit(items, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}

export function decodeEntities(text) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, dec, hex, name) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return named[name.toLowerCase()] ?? match;
  });
}

/** "21-Dec-2026" -> "2026-12-21" */
function parseInfoparkDate(text) {
  const match = text?.match(/(\d{1,2})-([a-z]{3})[a-z]*-(\d{4})/i);
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  return month ? `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}` : '';
}

export function parseInfoparkList(html) {
  const pages = [...html.matchAll(/companies-job\?(?:[^"]*&(?:amp;)?)?page=(\d+)/g)].map((m) => Number(m[1]));
  const jobs = [];
  for (const card of html.split(/<div class="company-area job-area">/).slice(1)) {
    const title = card.match(/class="comp-name[^"]*"\s+title="([^"]*)"/)?.[1];
    // The site keeps an old link inside an HTML comment, so comments are removed first.
    const url = card.replace(/<!--[\s\S]*?-->/g, '').match(/href="(https:\/\/infopark\.in\/[^"]+)"/)?.[1];
    if (!title || !url) continue;
    const company = card.match(/class="job-comp-name[^"]*"\s+title="([^"]*)"/)?.[1] ?? 'Unknown';
    const experience = card.match(/icons\/job\.svg"[\s\S]*?<span>([\s\S]*?)<\/span>/)?.[1] ?? '';
    jobs.push({
      id: `infopark:${url.replace('https://infopark.in/', '')}`,
      source: 'Infopark',
      title: decodeEntities(title).trim(),
      company: decodeEntities(company).trim(),
      experience: decodeEntities(experience).replace(/\s+/g, ' ').trim(),
      postedDate: parseInfoparkDate(card.match(/Created Date:\s*([\w-]+)/)?.[1]),
      closingDate: parseInfoparkDate(card.match(/End Date:\s*([\w-]+)/)?.[1]),
      url,
    });
  }
  return { jobs, lastPage: Math.max(1, ...pages) };
}

export function parseTechnoparkList(json) {
  const body = JSON.parse(json);
  if (!Array.isArray(body.data)) throw new Error('Technopark returned an unexpected response');
  const jobs = body.data.map((job) => ({
    id: `technopark:${job.id}`,
    source: 'Technopark',
    title: job.job_title.trim(),
    company: job.company?.company?.trim() || 'Unknown',
    experience: '',
    postedDate: job.posted_date ?? '',
    closingDate: job.closing_date ?? '',
    url: `${TECHNOPARK_URL}/job-details/${job.id}?job=${encodeURIComponent(job.job_title)}`,
  }));
  return { jobs, lastPage: body.last_page ?? 1 };
}

const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

function firstRecruiterEmail(text) {
  return (text.match(EMAIL_PATTERN) ?? []).find(
    (email) => !/@(?:[\w-]+\.)*(?:infopark|technopark)\.in$/i.test(email) && !/\.(?:png|jpe?g|webp|svg|gif)$/i.test(email),
  ) ?? '';
}

export function parseInfoparkEmail(html) {
  const decoded = decodeEntities(html);
  const mailtos = [...decoded.matchAll(/href="mailto:([^"?]+)/gi)].map((m) => m[1]).join(' ');
  return firstRecruiterEmail(mailtos) || firstRecruiterEmail(decoded);
}

export function parseTechnoparkEmail(html) {
  const page = html.match(/data-page="([^"]+)"/)?.[1];
  if (!page) throw new Error('Technopark job page has an unexpected layout');
  const listing = JSON.parse(decodeEntities(page)).props?.jobListing;
  return firstRecruiterEmail(listing?.contact_email ?? '')
    || firstRecruiterEmail(decodeEntities(`${listing?.job_description ?? ''} ${listing?.preferred_skills ?? ''}`));
}

const SOURCES = [
  {
    name: 'Infopark',
    pageUrl: (page) => `${INFOPARK_URL}?page=${page}`,
    accept: 'text/html',
    parseList: parseInfoparkList,
    parseEmail: parseInfoparkEmail,
  },
  {
    name: 'Technopark',
    pageUrl: (page) => `${TECHNOPARK_URL}/api/paginated-jobs?page=${page}&search=&type=`,
    accept: 'application/json',
    parseList: parseTechnoparkList,
    parseEmail: parseTechnoparkEmail,
  },
];

const listCache = new Map();
const emailCache = new Map();

/** Remembers a successful result for CACHE_MS; failures are retried on the next call. */
function cached(cache, key, load) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const promise = load();
  cache.set(key, { promise, expires: Date.now() + CACHE_MS });
  promise.catch(() => cache.delete(key));
  return promise;
}

async function loadAllListings(source) {
  const load = async (page) => source.parseList(await fetchText(source.pageUrl(page), source.accept));
  const first = await load(1);
  // An empty first page means the site changed; report it instead of showing "0 matches".
  if (first.jobs.length === 0) throw new Error(`${source.name} returned no listings; its page layout may have changed`);
  const rest = await mapLimit(Array.from({ length: first.lastPage - 1 }, (_, i) => i + 2), load);
  const byId = new Map([first, ...rest].flatMap((page) => page.jobs).map((job) => [job.id, job]));
  return [...byId.values()];
}

function todayInIndia() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** The same opening is often posted twice, or on both parks; keep one so nobody is emailed twice. */
function removeDuplicates(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const key = `${normalizeTitle(job.title)}|${job.email.toLowerCase() || normalizeTitle(job.company)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Reads every page of both job portals and returns open jobs whose title matches a keyword. */
export async function searchJobs(keywords) {
  const today = todayInIndia();
  const found = await Promise.all(SOURCES.map(async (source) => {
    try {
      const listings = await cached(listCache, source.name, () => loadAllListings(source));
      const matches = listings
        .filter((job) => !job.closingDate || job.closingDate >= today)
        .map((job) => ({ ...job, matchedKeywords: matchKeywords(job.title, keywords) }))
        .filter((job) => job.matchedKeywords.length > 0);
      const jobs = await mapLimit(matches, async (job) => {
        try {
          const email = await cached(emailCache, job.id, async () => source.parseEmail(await fetchText(job.url)));
          return { ...job, email };
        } catch (error) {
          console.error(`Could not read ${job.url}: ${error.message}`);
          return { ...job, email: '', emailError: true };
        }
      });
      return { jobs, summary: { name: source.name, scanned: listings.length } };
    } catch (error) {
      console.error(`${source.name} search failed: ${error.message}`);
      return { jobs: [], summary: { name: source.name, scanned: 0, error: error.message } };
    }
  }));

  const jobs = removeDuplicates(found.flatMap((result) => result.jobs))
    .sort((a, b) => b.postedDate.localeCompare(a.postedDate));
  const sources = found.map(({ summary }) => ({
    ...summary,
    matched: jobs.filter((job) => job.source === summary.name).length,
  }));
  return { jobs, sources, updatedAt: new Date().toISOString() };
}
