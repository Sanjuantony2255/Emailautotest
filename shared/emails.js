// Email address helpers shared by the server, the job search and the page.

/** A single, plain address: what the recipient box accepts and what the server will send to. */
export const EMAIL = /^[^\s@,;<>()[\]"]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

const FIND_EMAILS = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

/** Splits text typed or pasted into the recipient box ("a@x.com, b@y.com\nName <c@z.com>") into addresses. */
export function splitAddresses(text) {
  return String(text ?? '')
    .replace(/[<>]/g, ' ')
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^mailto:/i, '').replace(/[.]+$/, ''))
    .filter(Boolean);
}

/** Adds new addresses to a list, ignoring case-insensitive duplicates. Returns { list, invalid, duplicates }. */
export function addAddresses(list, text) {
  const next = [...list];
  const seen = new Set(list.map((address) => address.toLowerCase()));
  const invalid = [];
  let duplicates = 0;
  const parts = splitAddresses(text);
  // In a pasted "Name <address>" list the names are not mistakes; only flag them when nothing else was found.
  const hasAddress = parts.some((part) => EMAIL.test(part));
  for (const address of parts) {
    if (!EMAIL.test(address)) {
      if (address.includes('@') || !hasAddress) invalid.push(address);
    }
    else if (seen.has(address.toLowerCase())) duplicates += 1;
    else {
      seen.add(address.toLowerCase());
      next.push(address);
    }
  }
  return { list: next, invalid, duplicates };
}

// ---------------------------------------------------------------------------
// Finding recruiter addresses in job postings

/** Addresses that are never a recruiter: the job portals themselves, placeholders and website plumbing. */
const IGNORED_DOMAIN = /(?:^|\.)(?:infopark\.in|technopark\.in|technopark\.org|cyberparks\.in|cyberparkkerala\.org|example\.(?:com|org|net)|domain\.com|email\.com|yourcompany\.com|company\.com|sentry\.io|wixpress\.com|sentry-next\.wixpress\.com|w3\.org|schema\.org|googlegroups\.com)$/i;
const IGNORED_LOCAL = /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|webmaster|abuse|privacy|your(?:name|email)?|name|email|user|username|test)$/i;
const FILE_LIKE = /\.(?:png|jpe?g|webp|svg|gif|bmp|ico|css|js|json|pdf|docx?)$/i;

/** Local parts that point at whoever reads applications, or away from them. */
const RECRUITER_WORDS = /(?:^|[._-])(?:hr|hrd|hrm|career|careers|job|jobs|recruit|recruiter|recruitment|recruiting|talent|talents|hiring|hire|people|resume|resumes|cv|apply|applications?|ta|staffing|placement|placements|humanresources?)(?:\d*)(?:$|[._-])|^(?:hr|career|job|recruit|talent|hiring)/i;
const GENERIC_WORDS = /^(?:info|contact|contactus|support|help|helpdesk|sales|admin|administrator|enquiry|enquiries|inquiry|hello|hi|office|marketing|billing|accounts?|finance|payroll|media|press|pr|social|feedback|service|services|customercare|care|team|business|bd|partners?|legal|compliance|security|it)\d*$/i;

/** Turns "hr [at] acme [dot] com", "hr(at)acme.com", "hr&#64;acme.com" and Cloudflare-protected addresses into plain text. */
export function revealEmails(text) {
  return String(text ?? '')
    .replace(/data-cfemail="([0-9a-f]+)"/gi, (match, hex) => ` ${decodeCloudflare(hex)} `)
    .replace(/\/cdn-cgi\/l\/email-protection#([0-9a-f]+)/gi, (match, hex) => ` ${decodeCloudflare(hex)} `)
    .replace(/&#0*64;|&#x0*40;|&commat;|＠/gi, '@')
    .replace(/\s*(?:\[|\(|\{|<)\s*(?:at|@)\s*(?:\]|\)|\}|>)\s*/gi, '@')
    .replace(/\s*(?:\[|\(|\{|<)\s*dot\s*(?:\]|\)|\}|>)\s*/gi, '.')
    .replace(/([a-z0-9._%+-]+)\s+(?:@)\s+([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})\b/gi, '$1@$2');
}

function decodeCloudflare(hex) {
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

function isUsable(email) {
  const [local, domain] = email.split('@');
  return local && domain
    && !IGNORED_DOMAIN.test(domain)
    && !IGNORED_LOCAL.test(local)
    && !FILE_LIKE.test(email)
    && !/^\d+$/.test(local)
    && local.length <= 64;
}

/** Every usable address in the text, lower-cased, in order of first appearance. */
export function findEmails(text) {
  const found = (revealEmails(text).match(FIND_EMAILS) ?? [])
    .map((email) => email.toLowerCase().replace(/^[._%+-]+/, '').replace(/\.+$/, ''))
    .filter(isUsable);
  return [...new Set(found)];
}

/** Higher is more likely to reach a recruiter. */
export function recruiterScore(email) {
  const local = email.split('@')[0];
  if (RECRUITER_WORDS.test(local)) return 2;
  if (GENERIC_WORDS.test(local)) return -1;
  return 1; // A named person, e.g. "deepa.m@", usually posted the job.
}

/**
 * Ranks the addresses found in a posting. Each entry of `sources` is [text, weight]: a dedicated
 * "contact email" field outranks a mailto link, which outranks an address that only appears in the text.
 * Returns up to `limit` addresses, best first.
 */
export function rankEmails(sources, limit = 5) {
  const best = new Map();
  sources.forEach(([text, weight], order) => {
    findEmails(text).forEach((email, index) => {
      const score = weight * 10 + recruiterScore(email) * 3 - order * 0.01 - index * 0.001;
      if (!best.has(email) || best.get(email) < score) best.set(email, score);
    });
  });
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([email]) => email);
}
