import { jobFacts, matchJob } from '../shared/matching.js';
import { profiles, SENDER } from '../shared/profiles.js';
import { sendWithGmail } from './gmail.js';

// GitHub Pages has no server: jobs come from a snapshot made at build time, and emails go out either through
// the Gmail API (when a Google client ID was given at build time) or by opening a Gmail draft.
export const IS_STATIC = import.meta.env.VITE_STATIC === 'true';
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
/** True when pressing Send really sends, rather than opening a Gmail draft. */
export const CAN_SEND_DIRECT = !IS_STATIC || GOOGLE_CLIENT_ID !== '';

export const fileUrl = (name) => import.meta.env.BASE_URL + encodeURI(name);

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error('Could not reach the server. Check that it is running and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error ?? `The server did not respond correctly (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export const getStatus = () => request('/api/status');

let snapshot = null;

/** Older snapshots had one address per job, and no experience or location. */
function complete(job) {
  const withList = { ...job, emails: job.emails ?? (job.email ? [job.email] : []), location: job.location ?? '' };
  return job.minExperience === undefined ? { ...withList, ...jobFacts(withList) } : withList;
}

/**
 * Jobs matching the keywords: by title, or with `searchDescription` also by description. Titles with an
 * `exclude` word, and senior roles, are left out.
 */
export async function findJobs(profileId, keywords, { exclude = [], searchDescription = false } = {}) {
  if (!IS_STATIC) {
    const query = new URLSearchParams({ profile: profileId, keywords: keywords.join(','), exclude: exclude.join(',') });
    if (searchDescription) query.set('descriptions', '1');
    const result = await request(`/api/jobs?${query}`);
    return { ...result, jobs: result.jobs.map(complete) };
  }
  snapshot ??= request(fileUrl('data/jobs.json'), { cache: 'no-cache' }).catch((error) => {
    snapshot = null;
    throw error;
  });
  const data = await snapshot;
  // Jobs may have closed since the snapshot was taken.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const jobs = data.jobs
    .filter((job) => !job.closingDate || job.closingDate >= today)
    .map((job) => ({ ...job, ...matchJob(job, keywords, { exclude, searchDescription }) }))
    .filter((job) => job.matchedIn)
    // The description text is only needed for matching.
    .map(({ text, ...job }) => complete(job)); // eslint-disable-line no-unused-vars
  const sources = data.sources.map((source) => ({ ...source, matched: jobs.filter((job) => job.source === source.name).length }));
  return { jobs, sources, updatedAt: data.updatedAt };
}

const post = (url, accessKey, body) => request(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Access-Key': encodeURIComponent(accessKey.trim()) },
  body: JSON.stringify(body),
});

/** Sends one email ({ to, subject, text, profile }) from SENDER, with the profile's attachment. */
export function sendEmail(message, accessKey) {
  if (!IS_STATIC) return post('/api/send-email', accessKey, message);
  const profile = profiles[message.profile];
  return sendWithGmail({
    clientId: GOOGLE_CLIENT_ID,
    from: SENDER,
    to: message.to,
    subject: message.subject,
    text: message.text,
    attachmentUrl: __ATTACHMENTS__.includes(profile.resumeName) ? fileUrl(profile.resumeName) : null,
    attachmentName: profile.resumeName,
    attachmentOptional: Boolean(profile.attachmentOptional),
  });
}

/** Signs in to Gmail without sending anything. */
export const verifyEmail = (accessKey) => post('/api/verify-email', accessKey, {});

/**
 * A Gmail draft. With several recipients and `hideRecipients` (the default) they go in Bcc, so they do not
 * see each other's addresses. authuser opens it in the sender's account when several are signed in.
 */
export function gmailLink({ to, subject, text, hideRecipients = true }) {
  const list = Array.isArray(to) ? to : [to];
  const addressing = list.length > 1 && hideRecipients ? { bcc: list.join(',') } : { to: list.join(',') };
  const query = new URLSearchParams({ authuser: SENDER.email, view: 'cm', fs: '1', ...addressing, su: subject, body: text });
  return `https://mail.google.com/mail/?${query}`;
}
