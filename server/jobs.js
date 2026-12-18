import { rankEmails } from '../shared/emails.js';
import { matchKeywords, normalizeTitle } from '../shared/matching.js';

const INFOPARK_URL = 'https://infopark.in/companies-job';
const TECHNOPARK_URL = 'https://technopark.in';
const CYBERPARK_URL = 'https://cyberparks.in';
// Cyberpark postings have no closing date; older ones are usually filled.
const CYBERPARK_MAX_AGE_DAYS = 90;
const CONCURRENCY = 6;
const CACHE_MS = 10 * 60 * 1000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

async function fetchText(url, accept = 'text/html') {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: accept },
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
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', commat: '@' };
  return String(text).replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, dec, hex, name) => {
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

/** Addresses of all mailto: links in a page. */
function mailtoText(html) {
  return [...html.matchAll(/href=["']mailto:([^"'?]+)/gi)]
    .map((m) => {
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    })
    .join(' ');
}

/** Visible text of a page, so addresses inside scripts, stylesheets and comments are not picked up. */
function visibleText(html) {
  return decodeEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  );
}

/** Cloudflare hides addresses in attributes, so these are looked for in the raw page. */
function cloudflareText(html) {
  return [...html.matchAll(/data-cfemail="[0-9a-f]+"|email-protection#[0-9a-f]+/gi)].map((m) => m[0]).join(' ');
}

/** Recruiter addresses on an Infopark job page, best first. */
export function parseInfoparkEmails(html) {
  return rankEmails([[mailtoText(decodeEntities(html)), 2], [cloudflareText(html), 2], [visibleText(html), 1]]);
}

/** Recruiter addresses on a Technopark job page, best first. */
export function parseTechnoparkEmails(html) {
  const page = html.match(/data-page="([^"]+)"/)?.[1];
  if (!page) throw new Error('Technopark job page has an unexpected layout');
  const listing = JSON.parse(decodeEntities(page)).props?.jobListing ?? {};
  const description = [listing.job_description, listing.preferred_skills, listing.how_to_apply, listing.remarks]
    .filter(Boolean).join(' ');
  return rankEmails([
    [String(listing.contact_email ?? ''), 3],
    [mailtoText(description), 2],
    [visibleText(description), 1],
  ]);
}

/** Cyberpark Kozhikode publishes its jobs through the WordPress REST API, recruiter address included. */
export function parseCyberparkList(json, now = Date.now()) {
  const body = JSON.parse(json);
  if (!Array.isArray(body)) throw new Error('Cyberpark returned an unexpected response');
  const oldest = new Date(now - CYBERPARK_MAX_AGE_DAYS * 86400000).toISOString().slice(0, 10);
  const jobs = body
    .filter((job) => !Number(job.meta?._filled) && String(job.date ?? '').slice(0, 10) >= oldest)
    .map((job) => {
      const content = job.content?.rendered ?? '';
      const emails = rankEmails([
        [String(job.meta?._application ?? ''), 3],
        [mailtoText(content), 2],
        [visibleText(content), 1],
      ]);
      return {
        id: `cyberpark:${job.id}`,
        source: 'Cyberpark',
        title: decodeEntities(job.title?.rendered ?? '').trim(),
        company: decodeEntities(job.meta?._company_name ?? '').trim() || 'Unknown',
        experience: '',
        postedDate: String(job.date ?? '').slice(0, 10),
        closingDate: '',
        url: job.link,
        email: emails[0] ?? '',
        emails,
      };
    })
    .filter((job) => job.title && job.url);
  return { jobs, lastPage: 1 };
}

const SOURCES = [
  {
    name: 'Infopark',
    pageUrl: (page) => `${INFOPARK_URL}?page=${page}`,
    accept: 'text/html',
    parseList: parseInfoparkList,
    parseEmails: parseInfoparkEmails,
  },
  {
    name: 'Technopark',
    pageUrl: (page) => `${TECHNOPARK_URL}/api/paginated-jobs?page=${page}&search=&type=`,
    accept: 'application/json',
    parseList: parseTechnoparkList,
    parseEmails: parseTechnoparkEmails,
  },
  {
    name: 'Cyberpark',
    // One page holds every current posting (about 40), with the recruiter address in each.
    pageUrl: () => `${CYBERPARK_URL}/wp-json/wp/v2/job-listings?per_page=100&_fields=id,date,link,title,content,meta`,
    accept: 'application/json',
    parseList: parseCyberparkList,
  },
];

export const SOURCE_NAMES = SOURCES.map((source) => source.name);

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

/** The same opening is often posted twice, or on several parks; keep one so nobody is emailed twice. */
export function removeDuplicates(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const key = `${normalizeTitle(job.title)}|${job.email.toLowerCase() || normalizeTitle(job.company)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Finds the recruiter addresses of one job, from the listing itself or by reading its page. */
async function withEmails(source, job) {
  if (job.emails) return job;
  try {
    const emails = await cached(emailCache, job.id, async () => source.parseEmails(await fetchText(job.url)));
    return { ...job, email: emails[0] ?? '', emails };
  } catch (error) {
    console.error(`Could not read ${job.url}: ${error.message}`);
    return { ...job, email: '', emails: [], emailError: true };
  }
}

/**
 * Reads every page of each job portal and returns the open jobs whose title matches a keyword,
 * with the recruiter addresses found in each posting. With `keywords` set to null every open job
 * is returned; the GitHub Pages snapshot uses that and filters in the browser.
 */
export async function searchJobs(keywords) {
  const today = todayInIndia();
  const found = await Promise.all(SOURCES.map(async (source) => {
    try {
      const listings = await cached(listCache, source.name, () => loadAllListings(source));
      const matches = listings
        .filter((job) => !job.closingDate || job.closingDate >= today)
        .map((job) => ({ ...job, matchedKeywords: keywords ? matchKeywords(job.title, keywords) : [] }))
        .filter((job) => !keywords || job.matchedKeywords.length > 0);
      const jobs = await mapLimit(matches, (job) => withEmails(source, job));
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
