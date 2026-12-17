// GitHub Pages has no server: jobs come from a snapshot made at build time and emails open in Gmail.
export const IS_STATIC = import.meta.env.VITE_STATIC === 'true';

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

export async function findJobs(profileId) {
  if (!IS_STATIC) return request(`/api/jobs?profile=${profileId}`);
  const snapshot = await request(fileUrl('data/jobs.json'), { cache: 'no-cache' });
  // Jobs may have closed since the snapshot was taken.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const result = snapshot[profileId];
  return { ...result, jobs: result.jobs.filter((job) => !job.closingDate || job.closingDate >= today) };
}

const post = (url, accessKey, body) => request(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Access-Key': encodeURIComponent(accessKey.trim()) },
  body: JSON.stringify(body),
});

export const sendEmail = (message, accessKey) => post('/api/send-email', accessKey, message);

/** Signs in to Gmail without sending anything. */
export const verifyEmail = (accessKey) => post('/api/verify-email', accessKey, {});

export function gmailLink({ to, subject, text }) {
  const query = new URLSearchParams({ view: 'cm', fs: '1', to, su: subject, body: text });
  return `https://mail.google.com/mail/?${query}`;
}
