// Sends email straight from the browser through the Gmail API, for the GitHub Pages site, which has no server.
// The visitor signs in with Google in a pop-up; the token stays in memory only and lasts about an hour.
// Needs VITE_GOOGLE_CLIENT_ID at build time (see README: "Send from GitHub Pages").

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

let scriptPromise = null;
let token = null;
const attachmentCache = new Map();

/** Loads Google's sign-in library. Called early so the pop-up can open straight from the click. */
export function loadGoogle() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = resolve;
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Could not load Google sign-in. Check your connection or ad blocker and try again.'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

export const isSignedIn = () => Boolean(token && token.expires > Date.now() + 60_000);

/** The Google account the token belongs to. */
export const signedInEmail = () => (isSignedIn() ? token.email : '');

export function signOut() {
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token.value, () => {});
  token = null;
}

/** Opens Google's consent pop-up unless a valid token for `expectedEmail` is already held. */
export async function signIn(clientId, expectedEmail) {
  if (isSignedIn()) return;
  await loadGoogle();
  await new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      // "email" only reveals the account's address, to check it is the right one.
      scope: `${SCOPE} email`,
      hint: expectedEmail,
      callback: (response) => {
        if (response.error || !window.google.accounts.oauth2.hasGrantedAllScopes(response, SCOPE)) {
          reject(Object.assign(new Error('Google did not allow sending. Sign in again and tick "Send email on your behalf".'), { status: 401 }));
          return;
        }
        token = { value: response.access_token, expires: Date.now() + Number(response.expires_in) * 1000, email: '' };
        resolve();
      },
      error_callback: (error) => {
        const closed = error?.type === 'popup_closed' || error?.type === 'popup_failed_to_open';
        reject(Object.assign(
          new Error(closed ? 'Google sign-in was closed or blocked. Allow pop-ups for this site and press send again.' : 'Google sign-in failed.'),
          { status: 401 },
        ));
      },
    });
    client.requestAccessToken();
  });

  const info = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${token.value}` } })
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}));
  token.email = String(info.email ?? '').toLowerCase();
  if (expectedEmail && token.email !== expectedEmail.toLowerCase()) {
    const used = token.email || 'another account';
    signOut();
    throw Object.assign(new Error(`You signed in as ${used}. Emails are only sent from ${expectedEmail}; press the button again and choose that account.`), { status: 401 });
  }
}

function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const base64Text = (text) => base64(new TextEncoder().encode(text));
const wrap = (b64) => b64.replace(/.{76}/g, '$&\r\n');
const header = (text) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${base64Text(text)}?=`);
const quoted = (name) => name.replace(/["\\\r\n]/g, '_');

async function loadAttachment(url, name, optional) {
  if (!attachmentCache.has(url)) {
    attachmentCache.set(url, (async () => {
      const response = await fetch(url);
      if (!response.ok) return null;
      return { name, data: base64(new Uint8Array(await response.arrayBuffer())) };
    })().catch(() => null));
  }
  const file = await attachmentCache.get(url);
  if (!file) attachmentCache.delete(url);
  if (!file && !optional) throw new Error(`Could not load the attachment "${name}".`);
  return file;
}

/** Builds a MIME message with a UTF-8 body and an optional PDF attachment. */
export function buildMessage({ from, to, subject, text, attachment }) {
  const boundary = `rm-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const lines = [
    ...(from ? [`From: ${header(from.name)} <${from.email}>`] : []),
    `To: ${Array.isArray(to) ? to.join(', ') : to}`,
    `Subject: ${header(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(base64Text(text)),
  ];
  if (attachment) {
    lines.push(
      `--${boundary}`,
      `Content-Type: application/pdf; name="${quoted(attachment.name)}"`,
      `Content-Disposition: attachment; filename="${quoted(attachment.name)}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap(attachment.data),
    );
  }
  lines.push(`--${boundary}--`, '');
  return lines.join('\r\n');
}

/**
 * Sends one email. Errors carry a status: 401 and 503 mean every further email would fail too,
 * so a batch stops, as it does with the server.
 */
export async function sendWithGmail({ clientId, from, to, subject, text, attachmentUrl, attachmentName, attachmentOptional }) {
  await signIn(clientId, from?.email); // First, so the pop-up opens while the click still counts.
  const attachment = attachmentUrl ? await loadAttachment(attachmentUrl, attachmentName, attachmentOptional) : null;
  const raw = base64Text(buildMessage({ from, to, subject, text, attachment })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  let response;
  try {
    response = await fetch(SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    });
  } catch {
    throw Object.assign(new Error('Could not reach Gmail. Check your connection and try again.'), { status: 503 });
  }
  if (response.ok) return { message: 'Email sent.' };

  const detail = (await response.json().catch(() => null))?.error?.message ?? `HTTP ${response.status}`;
  if (response.status === 401) {
    token = null;
    throw Object.assign(new Error('Your Google sign-in expired. Press send again to sign in.'), { status: 401 });
  }
  if (response.status === 403 || response.status === 429) {
    throw Object.assign(new Error(`Gmail refused to send: ${detail}`), { status: 503 });
  }
  throw Object.assign(new Error(`Gmail could not send this email: ${detail}`), { status: response.status });
}
