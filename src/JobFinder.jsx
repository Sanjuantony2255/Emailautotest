import { useRef, useState } from 'react';
import { Search, Send, Square, Terminal } from 'lucide-react';
import { CURRENT_EMPLOYER } from '../shared/profiles.js';
import { findJobs, gmailLink, IS_STATIC, sendEmail } from './api.js';

const SENT_KEY = 'recruitmail-sent';

function loadSent() {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY)) ?? {};
  } catch {
    return {};
  }
}

function saveSent(sent) {
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify(sent));
  } catch {
    // Storage can be blocked; the history then lasts until the page closes.
  }
}

const formatDate = (date) => (date
  ? new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  : '—');

const subjectFor = (job) => `Job Application for ${job.title}`;
const isCurrentEmployer = (job) => job.company.toLowerCase().includes(CURRENT_EMPLOYER);

export default function JobFinder({ profile, body, accessKey, canSend, busy, setBusy }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [progress, setProgress] = useState({});
  const [summary, setSummary] = useState('');
  const [sent, setSent] = useState(loadSent);
  const stopRequested = useRef(false);

  const jobs = result?.jobs ?? [];
  const selectable = jobs.filter((job) => job.email && !sent[job.id]);
  const chosen = selectable.filter((job) => selected.has(job.id));

  const search = async () => {
    setBusy('searching');
    setError('');
    setSummary('');
    setProgress({});
    setResult(null);
    try {
      const data = await findJobs(profile.id);
      setResult(data);
      setSelected(new Set(data.jobs.filter((job) => !isCurrentEmployer(job)).map((job) => job.id)));
    } catch (searchError) {
      setError(searchError.message);
    } finally {
      setBusy('');
    }
  };

  const markSent = (job) => setSent((previous) => {
    const next = { ...previous, [job.id]: new Date().toLocaleDateString('en-CA') };
    saveSent(next);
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
    for (const job of chosen) {
      if (stopRequested.current) break;
      setProgress((previous) => ({ ...previous, [job.id]: { text: 'Sending…' } }));
      try {
        await sendEmail({ to: job.email, subject: subjectFor(job), text: body, profile: profile.id }, accessKey);
        sentCount += 1;
        markSent(job);
        setProgress((previous) => ({ ...previous, [job.id]: undefined }));
      } catch (sendError) {
        failedCount += 1;
        setProgress((previous) => ({ ...previous, [job.id]: { text: sendError.message, failed: true } }));
        // A wrong key or missing Gmail setup would fail for every remaining job too.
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
    if (sent[job.id]) return <span className="text-success">{IS_STATIC ? 'Opened' : 'Sent'} {formatDate(sent[job.id])}</span>;
    if (job.emailError) return <span className="text-error">Could not read posting</span>;
    if (!job.email) return 'No email, apply on site';
    if (isCurrentEmployer(job)) return 'Current employer';
    return 'Ready';
  };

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
        Searches every open listing on <strong>Infopark</strong> and <strong>Technopark</strong> for the keywords below,
        leaving out senior, lead and manager roles.{' '}
        {IS_STATIC
          ? 'Open each application in Gmail, attach your resume, and send it.'
          : <>Nothing is sent until you review the list and press send. Each email uses the message above, the subject “Job Application for [job title]”, and attaches <strong>{profile.resumeName}</strong>.</>}
      </p>
      <ul className="keywords" aria-label="Search keywords">
        {profile.keywords.map((keyword) => <li key={keyword}>{keyword}</li>)}
      </ul>

      <div aria-live="polite">
        {busy === 'searching' && <p className="help-text">Reading all Infopark and Technopark listings…</p>}
        {error && <p className="text-error">{error}</p>}
        {result && (
          <p className="help-text">
            {result.sources.map((source) => (
              <span key={source.name} className={`source-summary ${source.error ? 'text-error' : ''}`}>
                <strong>{source.name}:</strong>{' '}
                {source.error
                  ? 'could not be searched, so its jobs are missing'
                  : `${jobs.filter((job) => job.source === source.name).length} matches in ${source.scanned} listings`}
              </span>
            ))}
            {IS_STATIC && <span className="source-summary">Updated {new Date(result.updatedAt).toLocaleString('en-IN')}</span>}
          </p>
        )}
      </div>

      {result && jobs.length === 0 && (
        <p className="empty-state">No open jobs match these keywords right now. Check again in a day or two.</p>
      )}
      {!result && !busy && !error && <p className="empty-state">Press “Find Jobs” to see today’s matches.</p>}

      {jobs.length > 0 && (
        <>
          <div className="table-wrap">
            <table className="jobs-table">
              <thead>
                <tr>
                  {!IS_STATIC && (
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all jobs"
                        checked={selectable.length > 0 && chosen.length === selectable.length}
                        disabled={Boolean(busy) || selectable.length === 0}
                        onChange={toggleAll}
                      />
                    </th>
                  )}
                  <th>Source</th>
                  <th>Job</th>
                  <th>Company</th>
                  <th>Recruiter email</th>
                  <th>Closes</th>
                  <th>Status</th>
                  {IS_STATIC && <th>Apply</th>}
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    {!IS_STATIC && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${job.title} at ${job.company}`}
                          checked={chosen.includes(job)}
                          disabled={Boolean(busy) || !selectable.includes(job)}
                          onChange={() => toggle(job.id)}
                        />
                      </td>
                    )}
                    <td><span className={`source-tag ${job.source.toLowerCase()}`}>{job.source}</span></td>
                    <td>
                      <a href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
                      {job.experience && <div className="job-experience">Experience: {job.experience}</div>}
                    </td>
                    <td>{job.company}</td>
                    <td className="job-email">{job.email || '—'}</td>
                    <td className="nowrap">{formatDate(job.closingDate)}</td>
                    <td>{statusOf(job)}</td>
                    {IS_STATIC && (
                      <td className="nowrap">
                        {job.email
                          ? (
                            <a
                              href={gmailLink({ to: job.email, subject: subjectFor(job), text: body })}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() => markSent(job)}
                            >
                              Open in Gmail
                            </a>
                          )
                          : <a href={job.url} target="_blank" rel="noreferrer">View posting</a>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!IS_STATIC && (
            <div className="send-bar">
              {busy === 'sending'
                ? (
                  <button type="button" className="btn btn-secondary" onClick={() => { stopRequested.current = true; }}>
                    <Square size={16} /> Stop sending
                  </button>
                )
                : (
                  <button type="button" className="btn btn-primary" onClick={apply} disabled={!canSend || Boolean(busy) || chosen.length === 0}>
                    <Send size={18} /> Send {chosen.length} {chosen.length === 1 ? 'application' : 'applications'}
                  </button>
                )}
              <span className="help-text" role="status">{summary}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
