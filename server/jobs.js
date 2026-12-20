import { rankEmails } from '../shared/emails.js';
import { isExcludedTitle, jobFacts, matchJob, matchKeywords, normalizeTitle } from '../shared/matching.js';

const INFOPARK_URL = 'https://infopark.in/companies-job';
const TECHNOPARK_URL = 'https://technopark.in';
const CYBERPARK_URL = 'https://cyberparks.in';
// Cyberpark postings have no closing date; older ones are usually filled.
const CYBERPARK_MAX_AGE_DAYS = 90;
const CONCURRENCY = 8;
const CACHE_MS = 10 * 60 * 1000;
// Descriptions are kept for keyword and experience searches; longer ones are cut, as the start says what matters.
const MAX_DESCRIPTION = 6000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

async function fetchText(url, accept = 'text/html') {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: accept },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
        // A missing or forbidden page stays that way; only timeouts, rate limits and server errors are retried.
        error.final = response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
        throw error;
      }
      return await response.text();
    } catch (error) {
      if (attempt >= 3 || error.final) throw error;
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
    const location = card.match(/icons\/location\.svg"[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? '';
    jobs.push({
      id: `infopark:${url.replace('https://infopark.in/', '')}`,
      source: 'Infopark',
      title: decodeEntities(title).trim(),
      company: decodeEntities(company).trim(),
      location: decodeEntities(location).replace(/\s+/g, ' ').trim() || 'Infopark, Kochi',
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
    location: 'Technopark, Thiruvananthapuram',
    experience: '',
    postedDate: job.posted_date ?? '',
    closingDate: job.closing_date ?? '',
    url: `${TECHNOPARK_URL}/job-details/${job.id}?job=${encodeURIComponent(job.job_title)}`,
    ...(job.is_walk_in ? { walkIn: true, walkInDate: job.walk_in_start_date ?? '' } : {}),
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

/** Plain text of a description: one space between words, blank lines kept as line breaks, cut to a sane length. */
function plainText(html) {
  return visibleText(html)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, MAX_DESCRIPTION);
}

/** Recruiter addresses (best first) and the description of an Infopark job page. */
export function parseInfoparkDetails(html) {
  const start = html.indexOf('apply-box');
  const end = html.indexOf('<footer', start);
  // The posting sits in the "apply-box"; the menus and footer around it say nothing about the job.
  const posting = start >= 0 ? html.slice(start, end > start ? end : undefined) : html;
  return {
    emails: rankEmails([[mailtoText(decodeEntities(html)), 2], [cloudflareText(html), 2], [visibleText(html), 1]]),
    description: plainText(posting.slice(posting.indexOf('>') + 1)),
  };
}

/** Recruiter addresses on an Infopark job page, best first. */
export const parseInfoparkEmails = (html) => parseInfoparkDetails(html).emails;

/** Recruiter addresses (best first) and the description of a Technopark job page. */
export function parseTechnoparkDetails(html) {
  const page = html.match(/data-page="([^"]+)"/)?.[1];
  if (!page) throw new Error('Technopark job page has an unexpected layout');
  const listing = JSON.parse(decodeEntities(page)).props?.jobListing ?? {};
  // The description fields hold HTML that is escaped a second time ("&lt;p&gt;"), so they are decoded again;
  // without that, mailto: links in them are never seen.
  const description = [listing.job_description, listing.preferred_skills, listing.walk_in_address, listing.how_to_apply, listing.remarks]
    .filter(Boolean).map((part) => decodeEntities(part)).join('\n');
  return {
    emails: rankEmails([
      [String(listing.contact_email ?? ''), 3],
      [mailtoText(description), 2],
      [visibleText(description), 1],
    ]),
    description: plainText(description),
  };
}

/** Recruiter addresses on a Technopark job page, best first. */
export const parseTechnoparkEmails = (html) => parseTechnoparkDetails(html).emails;

/** Cyberpark Kozhikode publishes its jobs through the WordPress REST API, recruiter address included. */
export function parseCyberparkList(json, now = Date.now()) {
  const body = JSON.parse(json);
  if (!Array.isArray(body)) throw new Error('Cyberpark returned an unexpected response');
  const oldest = new Date(now - CYBERPARK_MAX_AGE_DAYS * 86400000).toISOString().slice(0, 10);
  const jobs = body
    .filter((job) => !Number(job.meta?._filled) && String(job.date ?? '').slice(0, 10) >= oldest)
    .map((job) => {
      const content = job.content?.rendered ?? '';
      const application = String(job.meta?._application ?? '').trim();
      const emails = rankEmails([
        [application, 3],
        [mailtoText(content), 2],
        [visibleText(content), 1],
      ]);
      return {
        id: `cyberpark:${job.id}`,
        source: 'Cyberpark',
        title: decodeEntities(job.title?.rendered ?? '').trim(),
        company: decodeEntities(job.meta?._company_name ?? '').trim() || 'Unknown',
        location: decodeEntities(job.meta?._job_location ?? '').trim() || 'Cyberpark, Kozhikode',
        experience: '',
        postedDate: String(job.date ?? '').slice(0, 10),
        closingDate: '',
        url: job.link,
        // Some companies take applications on their own site instead of by email.
        ...(/^https?:\/\//i.test(application) ? { applyUrl: application } : {}),
        email: emails[0] ?? '',
        emails,
        description: plainText(content),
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
    parseDetails: parseInfoparkDetails,
  },
  {
    name: 'Technopark',
    pageUrl: (page) => `${TECHNOPARK_URL}/api/paginated-jobs?page=${page}&search=&type=`,
    accept: 'application/json',
    parseList: parseTechnoparkList,
    parseDetails: parseTechnoparkDetails,
  },
  {
    name: 'Cyberpark',
    // One page holds every current posting (about 40), with the recruiter address and description in each.
    pageUrl: () => `${CYBERPARK_URL}/wp-json/wp/v2/job-listings?per_page=100&_fields=id,date,link,title,content,meta`,
    accept: 'application/json',
    parseList: parseCyberparkList,
  },
];

export const SOURCE_NAMES = SOURCES.map((source) => source.name);

const listCache = new Map();
const detailCache = new Map();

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

/**
 * The same opening is often posted twice, or on several parks; keep one so nobody is emailed twice.
 * Of two copies, the one whose title matched (rather than only its description) is kept.
 */
export function removeDuplicates(jobs) {
  const kept = new Map();
  for (const job of jobs) {
    const key = `${normalizeTitle(job.title)}|${job.email.toLowerCase() || normalizeTitle(job.company)}`;
    const other = kept.get(key);
    if (!other || (other.matchedIn === 'description' && job.matchedIn === 'title')) kept.set(key, job);
  }
  return [...kept.values()];
}

/** Adds the recruiter addresses and description of one job, from the listing itself or by reading its page. */
async function withDetails(source, job) {
  if (job.emails) return job;
  try {
    const details = await cached(detailCache, job.id, async () => source.parseDetails(await fetchText(job.url)));
    return { ...job, email: details.emails[0] ?? '', emails: details.emails, description: details.description };
  } catch (error) {
    console.error(`Could not read ${job.url}: ${error.message}`);
    return { ...job, email: '', emails: [], description: '', emailError: true };
  }
}

/**
 * Reads every page of each job portal and returns the open jobs that match a keyword, with the recruiter
 * addresses found in each posting and the experience it asks for. A keyword must be in the title, or with
 * `searchDescription` in the description; titles with an `exclude` word, and senior roles, are left out.
 * With `keywords` set to null every open job is returned, description included; the GitHub Pages snapshot
 * uses that and filters in the browser.
 */
export async function searchJobs(keywords, { exclude = [], searchDescription = false } = {}) {
  const today = todayInIndia();
  const found = await Promise.all(SOURCES.map(async (source) => {
    try {
      const listings = await cached(listCache, source.name, () => loadAllListings(source));
      const open = listings.filter((job) => !job.closingDate || job.closingDate >= today);
      // Only postings that can still match are read: with titles alone, those whose title has a keyword.
      const candidates = !keywords ? open : open.filter((job) => !isExcludedTitle(job.title, exclude)
        && (searchDescription || matchKeywords(job.title, keywords).length > 0));
      const detailed = await mapLimit(candidates, (job) => withDetails(source, job));
      const jobs = detailed
        .map((job) => ({ ...job, ...(keywords ? matchJob(job, keywords, { exclude, searchDescription }) : { matchedKeywords: [], matchedIn: '' }) }))
        .filter((job) => !keywords || job.matchedIn)
        .map((job) => ({ ...job, ...jobFacts(job) }));
      return { jobs, summary: { name: source.name, scanned: listings.length, open: open.length } };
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
