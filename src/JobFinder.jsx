import { useRef, useState } from 'react';
import { RotateCcw, Search, Square, Terminal, UserPlus, Zap } from 'lucide-react';
import { CURRENT_EMPLOYER, SENDER, subjectForJob } from '../shared/profiles.js';
import { findJobs, gmailLink, IS_STATIC, sendEmail } from './api.js';
import ChipInput from './ChipInput.jsx';

const SENT_KEY = 'recruitmail-sent';
const keywordKey = (id) => `recruitmail-keywords-${id}`;
const DELAY_MS = 1500;

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be blocked; the data then lasts until the page closes.
  }
}

const formatDate = (date) => (date
  ? new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  : '—');

const isCurrentEmployer = (job) => job.company.toLowerCase().includes(CURRENT_EMPLOYER);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const parseKeywords = (text, list) => {
  const seen = new Set(list.map((word) => word.toLowerCase()));
  const next = [...list];
  for (const word of text.split(/[,;\n]+/).map((part) => part.trim()).filter(Boolean)) {
    if (!seen.has(word.toLowerCase()) && word.length <= 50) {
      seen.add(word.toLowerCase());
      next.push(word);
    }
  }
  return { items: next, invalid: [] };
};

export default function JobFinder({ profile, body, accessKey, automateReady, canSend, busy, setBusy, onAddRecipients, onSent }) {
  const [keywords, setKeywordsState] = useState(() => load(keywordKey(profile.id), profile.keywords));
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [picked, setPicked] = useState({});
  const [progress, setProgress] = useState({});
  const [summary, setSummary] = useState('');
  const [sent, setSent] = useState(() => load(SENT_KEY, {}));
  const [hideSent, setHideSent] = useState(false);
  const stopRequested = useRef(false);

  const setKeywords = (list) => {
    setKeywordsState(list);
    const isDefault = list.join('|') === profile.keywords.join('|');
    save(keywordKey(profile.id), isDefault ? undefined : list);
  };

  const emailOf = (job) => picked[job.id] ?? job.email;
  const allJobs = result?.jobs ?? [];
  const jobs = hideSent ? allJobs.filter((job) => !sent[job.id]) : allJobs;
  const selectable = jobs.filter((job) => emailOf(job) && !sent[job.id]);
  const chosen = selectable.filter((job) => selected.has(job.id));

  const search = async () => {
    if (keywords.length === 0) {
      setError('Add at least one keyword.');
      return;
    }
    setBusy('searching');
    setError('');
    setSummary('');
    setProgress({});
    setResult(null);
    try {
      const data = await findJobs(profile.id, keywords);
      setResult(data);
      setPicked({});
      setSelected(new Set(data.jobs.filter((job) => job.email && !isCurrentEmployer(job)).map((job) => job.id)));
    } catch (searchError) {
      setError(searchError.message);
    } finally {
      setBusy('');
    }
  };

  const markSent = (job, manual = false) => setSent((previous) => {
    const next = { ...previous, [job.id]: { date: new Date().toLocaleDateString('en-CA'), manual } };
    save(SENT_KEY, next);
    return next;
  });

  const apply = async () => {
    stopRequested.current = false;
    setBusy('sending');
    setError('');
    setSummary('');
    setProgress({});
    let sentCount = 0;
    let failedCount = 0;
    for (const [index, job] of chosen.entries()) {
      if (stopRequested.current) break;
      if (index > 0) await wait(DELAY_MS);
      setProgress((previous) => ({ ...previous, [job.id]: { text: 'Sending…' } }));
      try {
        await sendEmail({ to: emailOf(job), subject: subjectForJob(job), text: body, profile: profile.id }, accessKey);
        sentCount += 1;
        markSent(job);
        onSent?.();
        setProgress((previous) => ({ ...previous, [job.id]: undefined }));
      } catch (sendError) {
        failedCount += 1;
        setProgress((previous) => ({ ...previous, [job.id]: { text: sendError.message, failed: true } }));
        // A wrong key, missing Gmail setup or refused sign-in would fail for every remaining job too.
        if (sendError.status === 401 || sendError.status === 503) {
          setError(sendError.message);
          break;
        }
      }
    }
    setSummary(`${sentCount} sent, ${failedCount} failed, ${chosen.length - sentCount - failedCount} not attempted.`);
    setBusy('');
  };

  const toggle = (id) => setSelected((previous) => {
    const next = new Set(previous);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const toggleAll = () => setSelected(
    chosen.length === selectable.length ? new Set() : new Set(selectable.map((job) => job.id)),
  );

  const statusOf = (job) => {
    if (progress[job.id]) return <span className={progress[job.id].failed ? 'text-error' : ''}>{progress[job.id].text}</span>;
    if (sent[job.id]) return <span className="text-success">{sent[job.id].manual ? 'Opened in Gmail' : 'Sent'} {formatDate(sent[job.id].date ?? sent[job.id])}</span>;
    if (job.emailError) return <span className="text-error">Could not read posting</span>;
    if (!job.email) return 'No email, apply on site';
    if (isCurrentEmployer(job)) return 'Current employer';
    return 'Ready';
  };

  const withEmail = allJobs.filter((job) => job.email).length;
  const sourceNames = result?.sources.map((source) => source.name) ?? ['Infopark', 'Technopark', 'Cyberpark'];

  return (
    <section className="glass-panel delay-300 automation-panel">
      <div className="panel-title finder-title">
        <Terminal size={24} />
        <h2>Find {profile.title} Jobs</h2>
        <button type="button" className="btn btn-primary" onClick={search} disabled={Boolean(busy)}>
          <Search size={18} />
          {busy === 'searching' ? 'Searching…' : 'Find Jobs'}
        </button>
      </div>

      <p className="help-text">
        Searches every open listing on <strong>Infopark</strong>, <strong>Technopark</strong> and <strong>Cyberpark</strong> for
        job titles containing a keyword below, leaving out senior, lead and manager roles, and reads each posting for the
        recruiter's email. When a posting lists several addresses, the HR or careers address is chosen first; you can pick
        another. Nothing is sent until you press send.
      </p>

      <div className="form-group keyword-group">
        <div className="keyword-label">
          <label htmlFor={`keywords-${profile.id}`}>Keywords</label>
          {keywords.join('|') !== profile.keywords.join('|') && (
            <button type="button" className="link-button" onClick={() => setKeywords(profile.keywords)} disabled={Boolean(busy)}>
              <RotateCcw size={14} /> Reset
            </button>
          )}
        </div>
        <ChipInput
          id={`keywords-${profile.id}`}
          label="Add a keyword"
          items={keywords}
          onChange={setKeywords}
          parse={parseKeywords}
          separators={/[,;\n]/}
          disabled={Boolean(busy)}
          placeholder="e.g. qa, test engineer"
        />
      </div>

      <div aria-live="polite">
        {busy === 'searching' && <p className="help-text">Reading all {sourceNames.join(', ')} listings… this can take up to a minute.</p>}
        {error && <p className="text-error">{error}</p>}
        {result && (
          <p className="help-text">
            {result.sources.map((source) => (
              <span key={source.name} className={`source-summary ${source.error ? 'text-error' : ''}`}>
                <strong>{source.name}:</strong>{' '}
                {source.error
                  ? 'could not be searched, so its jobs are missing'
                  : `${allJobs.filter((job) => job.source === source.name).length} matches in ${source.scanned} listings`}
              </span>
            ))}
            {allJobs.length > 0 && <span className="source-summary">{withEmail} of {allJobs.length} with a recruiter email</span>}
            {IS_STATIC && <span className="source-summary">Job list updated {new Date(result.updatedAt).toLocaleString('en-IN')}</span>}
          </p>
        )}
      </div>

      {result && allJobs.length === 0 && (
        <p className="empty-state">No open jobs match these keywords right now. Try other keywords, or check again in a day or two.</p>
      )}
      {!result && !busy && !error && <p className="empty-state">Press “Find Jobs” to see today’s matches.</p>}

      {allJobs.length > 0 && (
        <>
          <label className="inline-check">
            <input type="checkbox" checked={hideSent} onChange={(event) => setHideSent(event.target.checked)} />
            Hide jobs I have already applied to
          </label>
          <div className="table-wrap">
            <table className="jobs-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all jobs"
                      checked={selectable.length > 0 && chosen.length === selectable.length}
                      disabled={Boolean(busy) || selectable.length === 0}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Source</th>
                  <th>Job</th>
                  <th>Company</th>
                  <th>Recruiter email</th>
                  <th>Closes</th>
                  <th>Status</th>
                  <th>Send manually</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${job.title} at ${job.company}`}
                        checked={chosen.includes(job)}
                        disabled={Boolean(busy) || !selectable.includes(job)}
                        onChange={() => toggle(job.id)}
                      />
                    </td>
                    <td><span className={`source-tag ${job.source.toLowerCase()}`}>{job.source}</span></td>
                    <td>
                      <a href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
                      {job.experience && <div className="job-experience">Experience: {job.experience}</div>}
                      {job.postedDate && <div className="job-experience">Posted {formatDate(job.postedDate)}</div>}
                      <div className="job-subject">Subject: {subjectForJob(job)}</div>
                    </td>
                    <td>{job.company}</td>
                    <td className="job-email">
                      {job.emails.length > 1
                        ? (
                          <select
                            className="email-select"
                            aria-label={`Recruiter email for ${job.title}`}
                            value={emailOf(job)}
                            disabled={Boolean(busy)}
                            onChange={(event) => setPicked((previous) => ({ ...previous, [job.id]: event.target.value }))}
                          >
                            {job.emails.map((email) => <option key={email} value={email}>{email}</option>)}
                          </select>
                        )
                        : (job.email || '—')}
                    </td>
                    <td className="nowrap">{formatDate(job.closingDate)}</td>
                    <td>{statusOf(job)}</td>
                    <td className="nowrap">
                      {emailOf(job)
                        ? (
                          <a
                            href={gmailLink({ to: emailOf(job), subject: subjectForJob(job), text: body })}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => markSent(job, true)}
                          >
                            Open in Gmail
                          </a>
                        )
                        : <a href={job.url} target="_blank" rel="noreferrer">Apply on site</a>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="send-bar">
            {busy === 'sending'
              ? (
                <button type="button" className="btn btn-secondary" onClick={() => { stopRequested.current = true; }}>
                  <Square size={16} /> Stop sending
                </button>
              )
              : (
                <button type="button" className="btn btn-primary" onClick={apply} disabled={!automateReady || !canSend || Boolean(busy) || chosen.length === 0}>
                  <Zap size={18} /> Automate send {chosen.length} {chosen.length === 1 ? 'application' : 'applications'}
                </button>
              )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={Boolean(busy) || chosen.length === 0}
              onClick={() => onAddRecipients(chosen.map((job) => ({ email: emailOf(job), job })))}
            >
              <UserPlus size={18} /> Add {chosen.length} to recipients
            </button>
            <span className="help-text" role="status">{summary}</span>
          </div>
          <p className="help-text">
            <strong>Automate send</strong> emails each selected recruiter from {SENDER.email}, with the message above,
            the subject shown under the job, and <strong>{profile.resumeName}</strong> attached.
            <strong> Open in Gmail</strong> lets you check and send one yourself.
            {!automateReady && ' Automate send is not set up on this site yet; see the note at the top.'}
          </p>
        </>
      )}
    </section>
  );
}
