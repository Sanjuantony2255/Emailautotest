import { useEffect, useRef, useState } from 'react';
import { Code, Edit, FileText, Mail, Send, Square, Terminal, User, Zap } from 'lucide-react';
import { addAddresses, EMAIL, splitAddresses } from '../shared/emails.js';
import { profiles, SENDER, subjectForJob } from '../shared/profiles.js';
import { CAN_SEND_DIRECT, fileUrl, getStatus, gmailLink, GOOGLE_CLIENT_ID, IS_STATIC, sendEmail, verifyEmail } from './api.js';
import ChipInput from './ChipInput.jsx';
import { isSignedIn, loadGoogle, signedInEmail, signOut } from './gmail.js';
import JobFinder from './JobFinder.jsx';

const ICONS = { QA: FileText, FullStack: Code, AssociateSE: Terminal, OlaComplaint: Mail };
// Pause between emails so Gmail does not treat a long list as spam.
const DELAY_MS = 1500;
const SETUP_URL = 'https://github.com/Sanjuantony2255/Emailautotest#send-from-github-pages-optional';

const initialDrafts = Object.fromEntries(Object.values(profiles).map((profile) => [
  profile.id,
  // `jobs` links a recipient added from the job list to its job, whose title becomes that email's subject.
  { to: [], toText: profile.defaultEmail ?? '', subject: profile.subject, body: profile.body, jobs: {} },
]));

const parseRecipients = (text, list) => {
  const result = addAddresses(list, text);
  return { items: result.list, invalid: result.invalid, note: result.duplicates ? `${result.duplicates} already in the list` : '' };
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function App() {
  const [activeId, setActiveId] = useState('QA');
  const [drafts, setDrafts] = useState(initialDrafts);
  const [server, setServer] = useState({ missingSettings: [], accessKeyRequired: false, sender: '' });
  const [serverError, setServerError] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState(null);
  const [connection, setConnection] = useState(null);
  const [delivery, setDelivery] = useState({});
  const [googleAccount, setGoogleAccount] = useState('');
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
  const automateReady = CAN_SEND_DIRECT && server.missingSettings.length === 0;
  const canSend = automateReady && (!server.accessKeyRequired || accessKey.trim() !== '');
  const attachmentReady = hasAttachment || Boolean(profile.attachmentOptional);

  // The Ola page keeps a plain To box: one email to all its addresses together.
  const olaAddresses = splitAddresses(draft.toText);
  const olaInvalid = olaAddresses.filter((address) => !EMAIL.test(address));
  const recipients = isJob ? draft.to : olaAddresses;
  const isComplete = Boolean(recipients.length > 0 && (isJob || olaInvalid.length === 0) && draft.subject.trim() && draft.body.trim());
  const subjectFor = (address) => (draft.jobs[address] ? subjectForJob(draft.jobs[address]) : draft.subject.trim());
  const linkedCount = draft.to.filter((address) => draft.jobs[address]).length;

  const updateDraft = (change, id = activeId) => {
    setDrafts((previous) => ({ ...previous, [id]: { ...previous[id], ...change } }));
    setStatus(null);
  };

  const setRecipients = (to) => {
    const jobs = Object.fromEntries(Object.entries(draft.jobs).filter(([address]) => to.includes(address)));
    updateDraft({ to, jobs });
    setDelivery({});
  };

  /** Adds recruiters chosen in the job list; each keeps its job so its email gets that job's subject. */
  const addRecipients = (entries) => {
    const result = addAddresses(draft.to, entries.map((entry) => entry.email).join(' '));
    const jobs = { ...draft.jobs };
    for (const { email, job } of entries) if (result.list.includes(email) && !jobs[email]) jobs[email] = job;
    updateDraft({ to: result.list, jobs });
    setDelivery({});
    setStatus({ ok: true, text: `${result.list.length - draft.to.length} added to the recipients.` });
    document.getElementById('to')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const switchProfile = (id) => {
    setActiveId(id);
    setStatus(null);
    setDelivery({});
  };

  /** Job pages: a separate email to each recipient, so nobody sees the other addresses. Ola: one email to all. */
  const handleAutomate = async () => {
    stopRequested.current = false;
    setBusy('email');
    setStatus(null);
    const batches = isJob
      ? draft.to.filter((address) => delivery[address]?.state !== 'sent').map((address) => [address])
      : [olaAddresses];
    let sent = 0;
    let failed = 0;
    let stoppedBy = '';
    for (const [index, batch] of batches.entries()) {
      if (stopRequested.current) break;
      if (index > 0) await wait(DELAY_MS);
      const mark = (state) => setDelivery((previous) => ({ ...previous, ...Object.fromEntries(batch.map((address) => [address, state])) }));
      mark({ state: 'sending' });
      try {
        await sendEmail({ to: isJob ? batch[0] : batch, subject: isJob ? subjectFor(batch[0]) : draft.subject, text: draft.body, profile: activeId }, accessKey);
        sent += 1;
        mark({ state: 'sent' });
        setGoogleAccount(signedInEmail());
      } catch (error) {
        failed += 1;
        mark({ state: 'failed', error: error.message });
        // A wrong key, missing Gmail setup or refused sign-in would fail for every remaining address too.
        if (error.status === 401 || error.status === 503) {
          stoppedBy = error.message;
          break;
        }
      }
    }
    if (!isJob) {
      setStatus(sent ? { ok: true, text: `Sent from ${SENDER.email}.` } : { ok: false, text: stoppedBy || 'The email was not sent.' });
    } else {
      const skipped = batches.length - sent - failed;
      const parts = [`${sent} of ${batches.length} sent from ${SENDER.email}`];
      if (failed) parts.push(`${failed} failed`);
      if (skipped) parts.push(`${skipped} not attempted`);
      setStatus(sent === 0 && stoppedBy
        ? { ok: false, text: stoppedBy }
        : { ok: failed === 0 && skipped === 0, text: `${parts.join(', ')}.${stoppedBy ? ` ${stoppedBy}` : ''}` });
    }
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
    const subject = draft.jobs[address] ? `Subject: ${subjectFor(address)}` : undefined;
    if (!item) return draft.jobs[address] ? { className: 'is-linked', label: 'job', title: subject } : null;
    if (item.state === 'sending') return { className: 'is-sending', label: 'sending…', title: subject };
    if (item.state === 'sent') return { className: 'is-sent', label: 'sent', title: subject };
    return { className: 'is-failed', label: 'failed', title: item.error };
  };

  const pending = isJob ? draft.to.filter((address) => delivery[address]?.state !== 'sent') : recipients;

  // Manual sending opens a Gmail draft. One recipient from the job list keeps its job's subject;
  // several share the template subject and go in Bcc. The Ola addresses stay visible in To.
  const manualLink = isComplete
    ? gmailLink({
      to: recipients,
      subject: recipients.length === 1 ? subjectFor(recipients[0]) : draft.subject,
      text: draft.body,
      hideRecipients: isJob,
    })
    : null;

  let hint = '';
  if (recipients.length === 0) hint = `Add ${isJob ? 'one or more recruiter' : 'an'} email address to continue.`;
  else if (!isJob && olaInvalid.length > 0) hint = `Not a valid email address: ${olaInvalid.join(', ')}`;
  else if (!draft.subject.trim() || !draft.body.trim()) hint = 'The subject and message cannot be empty.';
  else if (server.accessKeyRequired && !accessKey.trim()) hint = 'Enter your access key to use Automate send.';
  else if (IS_STATIC && GOOGLE_CLIENT_ID && !googleAccount) hint = `Automate send asks you to sign in as ${SENDER.email} the first time.`;

  let attachmentNote = 'Attached automatically by Automate send. With Send manually, download it and attach it in Gmail.';
  if (!hasAttachment) attachmentNote = 'This file is not included in this deployment.';
  if (!hasAttachment && profile.attachmentOptional) attachmentNote = 'Not included in this deployment; the email goes without it.';

  let automateLabel = 'Automate send';
  if (isJob && draft.to.length > 0) {
    automateLabel = pending.length === draft.to.length
      ? `Automate send to ${draft.to.length} ${draft.to.length === 1 ? 'recipient' : 'recipients'}`
      : `Automate send to ${pending.length} remaining`;
  }
  const wrongSender = !IS_STATIC && server.sender && server.sender.toLowerCase() !== SENDER.email;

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
          Automate send is off. Add {server.missingSettings.join(', ')} to the server settings, then restart or redeploy.
          Send manually and job search still work.
        </p>
      )}
      {IS_STATIC && !GOOGLE_CLIENT_ID && (
        <p className="notice">
          Automate send is not set up on this site yet: it needs a one-time Google sign-in setup for {SENDER.email} (
          <a href={SETUP_URL} target="_blank" rel="noreferrer">steps</a>). Until then use Send manually, which opens the email in Gmail.
        </p>
      )}
      {wrongSender && (
        <p className="notice">
          The server sends from {server.sender}, not {SENDER.email}. Set GMAIL_ADDRESS to {SENDER.email} and use that account's App Password.
        </p>
      )}

      <main className="main-content">
        <section className="glass-panel delay-200">
          <div className="panel-title">
            <User size={24} />
            <h2>Recipients</h2>
            {isJob && draft.to.length > 0 && <span className="count-badge">{draft.to.length}</span>}
          </div>
          <p className="from-line">
            <span>From</span> {SENDER.name} &lt;{SENDER.email}&gt;
          </p>
          {isJob
            ? (
              <div className="form-group">
                <label htmlFor="to">To (recruiter emails)</label>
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
                  <span className="help-text">Type or paste several addresses; press Enter or comma after each.</span>
                  {draft.to.length > 0 && (
                    <button type="button" className="link-button" onClick={() => setRecipients([])} disabled={Boolean(busy)}>
                      Clear all
                    </button>
                  )}
                </div>
                {linkedCount > 0 && (
                  <details className="subject-list">
                    <summary>{linkedCount} {linkedCount === 1 ? 'recipient gets' : 'recipients get'} a subject made from their job</summary>
                    <ul>
                      {draft.to.filter((address) => draft.jobs[address]).map((address) => (
                        <li key={address}><span className="job-email">{address}</span>: {subjectFor(address)}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )
            : (
              <div className="form-group">
                <label htmlFor="to">To</label>
                <input
                  id="to"
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  className="form-control"
                  value={draft.toText}
                  onChange={(event) => updateDraft({ toText: event.target.value })}
                  disabled={Boolean(busy)}
                />
              </div>
            )}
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
          {IS_STATIC && GOOGLE_CLIENT_ID && googleAccount && isSignedIn() && (
            <div className="connection">
              <span className="text-success">Signed in as {googleAccount}.</span>
              <button type="button" className="link-button" onClick={() => { signOut(); setGoogleAccount(''); }} disabled={Boolean(busy)}>
                Sign out
              </button>
            </div>
          )}
          <p className="help-text">
            {isJob
              ? <><strong>Automate send</strong> emails each address separately from {SENDER.email}, with the resume attached; recruiters added from the job list get a subject made from their job. <strong>Send manually</strong> opens the email in Gmail for you to check and send.</>
              : <><strong>Automate send</strong> emails all these addresses together from {SENDER.email}. <strong>Send manually</strong> opens it in Gmail.</>}
          </p>
        </section>

        <section className="glass-panel delay-300">
          <div className="panel-title">
            <Edit size={24} />
            <h2>Email Content</h2>
          </div>
          <div className="form-group">
            <label htmlFor="subject">{isJob ? 'Subject (for addresses not from the job list)' : 'Subject'}</label>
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

          <div className="send-buttons">
            {busy === 'email'
              ? (
                <button type="button" className="btn btn-secondary" onClick={() => { stopRequested.current = true; }}>
                  <Square size={16} /> Stop sending
                </button>
              )
              : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleAutomate}
                  disabled={!automateReady || !isComplete || !canSend || !attachmentReady || pending.length === 0 || Boolean(busy)}
                >
                  <Zap size={18} />
                  {automateLabel}
                </button>
              )}
            {manualLink && !busy
              ? (
                <a className="btn btn-secondary" href={manualLink} target="_blank" rel="noreferrer">
                  <Send size={18} /> Send manually
                </a>
              )
              : (
                <button type="button" className="btn btn-secondary" disabled>
                  <Send size={18} /> Send manually
                </button>
              )}
          </div>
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
            automateReady={automateReady}
            canSend={canSend && attachmentReady && draft.body.trim() !== ''}
            busy={busy}
            setBusy={setBusy}
            onAddRecipients={addRecipients}
            onSent={() => setGoogleAccount(signedInEmail())}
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
