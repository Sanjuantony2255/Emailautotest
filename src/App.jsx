import { useEffect, useState } from 'react';
import { Code, Edit, FileText, Mail, Send, Terminal, User } from 'lucide-react';
import { profiles } from '../shared/profiles.js';
import { fileUrl, getStatus, gmailLink, IS_STATIC, sendEmail, verifyEmail } from './api.js';
import JobFinder from './JobFinder.jsx';

const ICONS = { QA: FileText, FullStack: Code, AssociateSE: Terminal, OlaComplaint: Mail };

const initialDrafts = Object.fromEntries(Object.values(profiles).map((profile) => [
  profile.id,
  { to: profile.defaultEmail ?? '', subject: profile.subject, body: profile.body },
]));

function App() {
  const [activeId, setActiveId] = useState('QA');
  const [drafts, setDrafts] = useState(initialDrafts);
  const [server, setServer] = useState({ missingSettings: [], accessKeyRequired: false });
  const [serverError, setServerError] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState(null);
  const [connection, setConnection] = useState(null);

  useEffect(() => {
    if (IS_STATIC) return;
    getStatus().then(setServer, (error) => setServerError(error.message));
  }, []);

  const profile = profiles[activeId];
  const draft = drafts[activeId];
  const isJob = profile.keywords.length > 0;
  const hasAttachment = __ATTACHMENTS__.includes(profile.resumeName);
  const canSend = server.missingSettings.length === 0 && (!server.accessKeyRequired || accessKey.trim() !== '');
  const attachmentReady = hasAttachment || Boolean(profile.attachmentOptional);
  const isComplete = Boolean(draft.to.trim() && draft.subject.trim() && draft.body.trim());

  const updateDraft = (change) => {
    setDrafts((previous) => ({ ...previous, [activeId]: { ...previous[activeId], ...change } }));
    setStatus(null);
  };

  const switchProfile = (id) => {
    setActiveId(id);
    setStatus(null);
  };

  const handleSend = async () => {
    setBusy('email');
    setStatus(null);
    try {
      await sendEmail({ to: draft.to, subject: draft.subject, text: draft.body, profile: activeId }, accessKey);
      setStatus({ ok: true, text: 'Email sent successfully! 🚀' });
    } catch (error) {
      setStatus({ ok: false, text: error.message });
    } finally {
      setBusy('');
    }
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

  let hint = '';
  if (!draft.to.trim()) hint = `Enter ${isJob ? 'a recruiter' : 'an'} email address to continue.`;
  else if (!isComplete) hint = 'The subject and message cannot be empty.';
  else if (server.accessKeyRequired && !accessKey.trim()) hint = 'Enter your access key to send.';

  let attachmentNote = 'Attached automatically.';
  if (!hasAttachment) attachmentNote = 'This file is not included in this deployment.';
  if (!hasAttachment && profile.attachmentOptional) attachmentNote = 'Not included in this deployment; the email goes without it.';
  else if (hasAttachment && IS_STATIC) attachmentNote = 'Download it and attach it in Gmail.';

  return (
    <div className="app-container">
      <header className="header delay-100">
        <h1>RecruitMail Automator</h1>
        <p>Find matching jobs at Infopark and Technopark, and email the recruiters.</p>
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
            <h2>Recipient Details</h2>
          </div>
          <div className="form-group">
            <label htmlFor="to">{isJob ? 'To (recruiter email)' : 'To'}</label>
            <input
              id="to"
              type="text"
              inputMode="email"
              autoComplete="off"
              className="form-control"
              placeholder="e.g. hr@company.com"
              value={draft.to}
              onChange={(event) => updateDraft({ to: event.target.value })}
            />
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
          <p className="help-text">
            The <strong>{profile.title}</strong> template is ready to edit. Your changes are kept when you switch templates.
            Separate several addresses with commas.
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

          {IS_STATIC && isComplete && (
            <a
              className="btn btn-primary btn-block"
              href={gmailLink({ to: draft.to, subject: draft.subject, text: draft.body })}
              target="_blank"
              rel="noreferrer"
            >
              <Mail size={18} /> Open in Gmail
            </a>
          )}
          {!IS_STATIC && (
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleSend}
              disabled={!isComplete || !canSend || !attachmentReady || Boolean(busy)}
            >
              <Send size={18} />
              {busy === 'email' ? 'Sending…' : 'Send Email'}
            </button>
          )}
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
