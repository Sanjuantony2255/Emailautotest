import { useEffect, useRef, useState } from 'react';
import { Code, Edit, FileText, Mail, Send, Square, Terminal, User } from 'lucide-react';
import { addAddresses, splitAddresses } from '../shared/emails.js';
import { profiles } from '../shared/profiles.js';
import { CAN_SEND_DIRECT, fileUrl, getStatus, gmailLink, GOOGLE_CLIENT_ID, IS_STATIC, sendEmail, verifyEmail } from './api.js';
import ChipInput from './ChipInput.jsx';
import { isSignedIn, loadGoogle, signOut } from './gmail.js';
import JobFinder from './JobFinder.jsx';

const ICONS = { QA: FileText, FullStack: Code, AssociateSE: Terminal, OlaComplaint: Mail };
// Pause between emails so Gmail does not treat a long list as spam.
const DELAY_MS = 1500;

const initialDrafts = Object.fromEntries(Object.values(profiles).map((profile) => [
  profile.id,
  { to: splitAddresses(profile.defaultEmail ?? ''), subject: profile.subject, body: profile.body },
]));

const parseRecipients = (text, list) => {
  const result = addAddresses(list, text);
  return { items: result.list, invalid: result.invalid, note: result.duplicates ? `${result.duplicates} already in the list` : '' };
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function App() {
  const [activeId, setActiveId] = useState('QA');
  const [drafts, setDrafts] = useState(initialDrafts);
  const [server, setServer] = useState({ missingSettings: [], accessKeyRequired: false });
  const [serverError, setServerError] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState(null);
  const [connection, setConnection] = useState(null);
  const [delivery, setDelivery] = useState({});
  const [googleSignedIn, setGoogleSignedIn] = useState(false);
  const stopRequested = useRef(false);

  useEffect(() => {
    if (IS_STATIC) {
      if (GOOGLE_CLIENT_ID) loadGoogle().catch((error) => setServerError(error.message));
      return;
    }
    getStatus().then(setServer, (error) => setServerError(error.message));
  }, []);

  const profile = profiles[activeId];
  const draft = drafts[activeId];
  const isJob = profile.keywords.length > 0;
  const hasAttachment = __ATTACHMENTS__.includes(profile.resumeName);
  const canSend = CAN_SEND_DIRECT && server.missingSettings.length === 0 && (!server.accessKeyRequired || accessKey.trim() !== '');
  const attachmentReady = hasAttachment || Boolean(profile.attachmentOptional);
  const isComplete = Boolean(draft.to.length > 0 && draft.subject.trim() && draft.body.trim());

  const updateDraft = (change, id = activeId) => {
    setDrafts((previous) => ({ ...previous, [id]: { ...previous[id], ...change } }));
    setStatus(null);
  };

  const setRecipients = (to) => {
    updateDraft({ to });
    setDelivery({});
  };

  const addRecipients = (addresses) => {
    const result = addAddresses(draft.to, addresses.join(' '));
    setRecipients(result.list);
    setStatus({ ok: true, text: `${result.list.length - draft.to.length} added to the recipients.` });
    document.getElementById('to')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const switchProfile = (id) => {
    setActiveId(id);
    setStatus(null);
    setDelivery({});
  };

  /** Sends a separate email to each recipient, so nobody sees the other addresses. */
  const handleSend = async () => {
    stopRequested.current = false;
    setBusy('email');
    setStatus(null);
    const recipients = draft.to.filter((address) => delivery[address]?.state !== 'sent');
    let sent = 0;
    let failed = 0;
    let stoppedBy = '';
    for (const [index, address] of recipients.entries()) {
      if (stopRequested.current) break;
      if (index > 0) await wait(DELAY_MS);
      setDelivery((previous) => ({ ...previous, [address]: { state: 'sending' } }));
      try {
        await sendEmail({ to: address, subject: draft.subject, text: draft.body, profile: activeId }, accessKey);
        sent += 1;
        setDelivery((previous) => ({ ...previous, [address]: { state: 'sent' } }));
        setGoogleSignedIn(isSignedIn());
      } catch (error) {
        failed += 1;
        setDelivery((previous) => ({ ...previous, [address]: { state: 'failed', error: error.message } }));
        // A wrong key, missing Gmail setup or refused sign-in would fail for every remaining address too.
        if (error.status === 401 || error.status === 503) {
          stoppedBy = error.message;
          break;
        }
      }
    }
    const skipped = recipients.length - sent - failed;
    const parts = [`${sent} of ${recipients.length} sent`];
    if (failed) parts.push(`${failed} failed`);
    if (skipped) parts.push(`${skipped} not attempted`);
    setStatus({ ok: failed === 0 && skipped === 0, text: `${parts.join(', ')}.${stoppedBy ? ` ${stoppedBy}` : ''}` });
    setBusy('');
  };

  const handleVerify = async () => {
    setBusy('verify');
    setConnection(null);
    try {
      const { message } = await verifyEmail(accessKey);
      setConnection({ ok: true, text: message });
    } catch (error) {
      setConnection({ ok: false, text: error.message });
    } finally {
      setBusy('');
    }
  };

  const chipState = (address) => {
    const item = delivery[address];
    if (!item) return null;
    if (item.state === 'sending') return { className: 'is-sending', label: 'sending…' };
    if (item.state === 'sent') return { className: 'is-sent', label: 'sent' };
    return { className: 'is-failed', label: 'failed', title: item.error };
  };

  const pending = draft.to.filter((address) => delivery[address]?.state !== 'sent');

  let hint = '';
  if (draft.to.length === 0) hint = `Add ${isJob ? 'one or more recruiter' : 'one or more'} email addresses to continue.`;
  else if (!isComplete) hint = 'The subject and message cannot be empty.';
  else if (server.accessKeyRequired && !accessKey.trim()) hint = 'Enter your access key to send.';
  else if (IS_STATIC && GOOGLE_CLIENT_ID && !googleSignedIn) hint = 'Pressing send asks you to sign in with Google the first time.';

  let attachmentNote = 'Attached automatically.';
  if (!hasAttachment) attachmentNote = 'This file is not included in this deployment.';
  if (!hasAttachment && profile.attachmentOptional) attachmentNote = 'Not included in this deployment; the email goes without it.';
  else if (hasAttachment && !CAN_SEND_DIRECT) attachmentNote = 'Download it and attach it in Gmail.';

  const sendLabel = pending.length === draft.to.length
    ? `Send to ${draft.to.length} ${draft.to.length === 1 ? 'recipient' : 'recipients'}`
    : `Send to ${pending.length} remaining`;

  return (
    <div className="app-container">
      <header className="header delay-100">
        <h1>RecruitMail Automator</h1>
        <p>Find matching jobs at Infopark, Technopark and Cyberpark, and email the recruiters.</p>
        <nav className="profile-tabs" aria-label="Email templates">
          {Object.values(profiles).map(({ id, title }) => {
            const Icon = ICONS[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={activeId === id}
                disabled={Boolean(busy)}
                onClick={() => switchProfile(id)}
                className={`btn ${activeId === id ? 'btn-primary' : 'btn-secondary'}`}
              >
                <Icon size={18} />
                {title}
              </button>
            );
          })}
        </nav>
      </header>

      {serverError && <p className="notice" role="alert">{serverError}</p>}
      {server.missingSettings.length > 0 && (
        <p className="notice">
          Sending is off. Add {server.missingSettings.join(', ')} to the server settings, then restart or redeploy. Job search still works.
        </p>
      )}

      <main className="main-content">
        <section className="glass-panel delay-200">
          <div className="panel-title">
            <User size={24} />
            <h2>Recipients</h2>
            {draft.to.length > 0 && <span className="count-badge">{draft.to.length}</span>}
          </div>
          <div className="form-group">
            <label htmlFor="to">{isJob ? 'To (recruiter emails)' : 'To'}</label>
            <ChipInput
              id="to"
              label="Add email addresses"
              items={draft.to}
              onChange={setRecipients}
              parse={parseRecipients}
              chipState={chipState}
              disabled={Boolean(busy)}
              placeholder="hr@company.com, careers@other.com …"
            />
            <div className="recipient-tools">
              <span className="help-text">Press Enter or comma after each address, or paste a whole list.</span>
              {draft.to.length > 0 && (
                <button type="button" className="link-button" onClick={() => setRecipients([])} disabled={Boolean(busy)}>
                  Clear all
                </button>
              )}
            </div>
          </div>
          {server.accessKeyRequired && (
            <div className="form-group">
              <label htmlFor="access-key">Access key</label>
              <input
                id="access-key"
                type="password"
                autoComplete="off"
                className="form-control"
                value={accessKey}
                onChange={(event) => {
                  setAccessKey(event.target.value);
                  setConnection(null);
                }}
              />
            </div>
          )}
          {!IS_STATIC && server.missingSettings.length === 0 && (
            <div className="connection">
              <button type="button" className="btn btn-secondary" onClick={handleVerify} disabled={!canSend || Boolean(busy)}>
                {busy === 'verify' ? 'Checking…' : 'Check Gmail connection'}
              </button>
              <span role="status" className={connection?.ok ? 'text-success' : 'text-error'}>{connection?.text}</span>
            </div>
          )}
          {IS_STATIC && GOOGLE_CLIENT_ID && googleSignedIn && (
            <div className="connection">
              <span className="text-success">Signed in with Google.</span>
              <button type="button" className="link-button" onClick={() => { signOut(); setGoogleSignedIn(false); }} disabled={Boolean(busy)}>
                Sign out
              </button>
            </div>
          )}
          <p className="help-text">
            {CAN_SEND_DIRECT
              ? <>Each address gets its own copy of the <strong>{profile.title}</strong> email, so recruiters never see each other.</>
              : <>Opens one Gmail draft with every address in <strong>Bcc</strong>, so recruiters never see each other.</>}
            {' '}Your changes are kept when you switch templates.
          </p>
        </section>

        <section className="glass-panel delay-300">
          <div className="panel-title">
            <Edit size={24} />
            <h2>Email Content</h2>
          </div>
          <div className="form-group">
            <label htmlFor="subject">Subject</label>
            <input
              id="subject"
              type="text"
              className="form-control"
              value={draft.subject}
              onChange={(event) => updateDraft({ subject: event.target.value })}
            />
          </div>
          <div className="form-group">
            <label htmlFor="body">Message</label>
            <textarea
              id="body"
              className="form-control message-body"
              value={draft.body}
              onChange={(event) => updateDraft({ body: event.target.value })}
            />
          </div>

          <div className="attachment">
            <FileText size={24} color="var(--accent-primary)" />
            <div className="attachment-name">
              <strong>{profile.resumeName}</strong>
              <div>{attachmentNote}</div>
            </div>
            {hasAttachment && <a href={fileUrl(profile.resumeName)} download className="btn btn-secondary">Download</a>}
          </div>

          {!CAN_SEND_DIRECT && isComplete && (
            <a
              className="btn btn-primary btn-block"
              href={gmailLink({ to: draft.to, subject: draft.subject, text: draft.body })}
              target="_blank"
              rel="noreferrer"
            >
              <Mail size={18} /> Open in Gmail ({draft.to.length} {draft.to.length === 1 ? 'recipient' : 'recipients'})
            </a>
          )}
          {CAN_SEND_DIRECT && (busy === 'email'
            ? (
              <button type="button" className="btn btn-secondary btn-block" onClick={() => { stopRequested.current = true; }}>
                <Square size={16} /> Stop sending
              </button>
            )
            : (
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={handleSend}
                disabled={!isComplete || !canSend || !attachmentReady || pending.length === 0 || Boolean(busy)}
              >
                <Send size={18} />
                {sendLabel}
              </button>
            ))}
          <p className={`send-status ${status ? (status.ok ? 'text-success' : 'text-error') : ''}`} role="status">
            {status?.text ?? hint}
          </p>
        </section>

        {isJob && (
          <JobFinder
            key={activeId}
            profile={profile}
            body={draft.body}
            accessKey={accessKey}
            canSend={canSend && attachmentReady && draft.body.trim() !== ''}
            busy={busy}
            setBusy={setBusy}
            onAddRecipients={addRecipients}
            onSent={() => setGoogleSignedIn(isSignedIn())}
          />
        )}
      </main>

      <footer className="footer">
        Designed and Created by <strong>Web7TechSolutions</strong> of <span>Sanju Antony</span>.
      </footer>
    </div>
  );
}

export default App;
