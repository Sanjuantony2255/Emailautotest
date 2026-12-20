import { useRef, useState } from 'react';
import { Download, RotateCcw, Search, Square, Terminal, UserPlus, Zap } from 'lucide-react';
import { ageInDays, relevance, withinExperience } from '../shared/matching.js';
import { CURRENT_EMPLOYER, SENDER, subjectForJob } from '../shared/profiles.js';
import { findJobs, gmailLink, IS_STATIC, sendEmail } from './api.js';
import ChipInput from './ChipInput.jsx';

const SENT_KEY = 'recruitmail-sent';
// Recruiter addresses already emailed, so a recruiter with several postings is not emailed again and again.
const SENT_EMAILS_KEY = 'recruitmail-sent-emails';
const EXPERIENCE_KEY = 'recruitmail-max-experience';
const keywordKey = (id) => `recruitmail-keywords-${id}`;
const excludeKey = (id) => `recruitmail-exclude-${id}`;
const descriptionsKey = (id) => `recruitmail-descriptions-${id}`;
const DELAY_MS = 1500;
const SOURCES = ['Infopark', 'Technopark', 'Cyberpark'];
// Postings older than this are listed but not selected for you: some stay open for a year after being filled.
const STALE_DAYS = 180;

const EXPERIENCE_CHOICES = [
  { value: 'any', label: 'Any experience' },
  { value: '0', label: 'Freshers (0 years)' },
  { value: '1', label: 'Up to 1 year' },
  { value: '2', label: 'Up to 2 years' },
  { value: '3', label: 'Up to 3 years' },
  { value: '5', label: 'Up to 5 years' },
];

const AGE_CHOICES = [
  { value: 'any', label: 'Any time' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 3 months' },
  { value: '180', label: 'Last 6 months' },
];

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
const sameList = (a, b) => a.join('|') === b.join('|');

const parseWords = (text, list) => {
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

const SORTS = {
  best: (today) => (a, b) => relevance(b, today) - relevance(a, today) || b.postedDate.localeCompare(a.postedDate),
  newest: () => (a, b) => b.postedDate.localeCompare(a.postedDate),
  closing: () => (a, b) => (a.closingDate || '9999').localeCompare(b.closingDate || '9999'),
};

/** A spreadsheet cell; a leading = + - @ is escaped so a spreadsheet does not run it as a formula. */
const csvCell = (value) => {
  const text = String(value ?? '');
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};

export default function JobFinder({ profile, body, accessKey, automateReady, canSend, busy, setBusy, onAddRecipients, onSent }) {
  const defaultExclude = profile.exclude ?? [];
  const [keywords, setKeywordsState] = useState(() => load(keywordKey(profile.id), profile.keywords));
  const [exclude, setExcludeState] = useState(() => load(excludeKey(profile.id), defaultExclude));
  const [searchDescription, setSearchDescriptionState] = useState(() => load(descriptionsKey(profile.id), false));
  const [maxExperience, setMaxExperienceState] = useState(() => load(EXPERIENCE_KEY, '2'));
  const [freshersOnly, setFreshersOnly] = useState(false);
  const [postedWithin, setPostedWithin] = useState('any');
  const [sortBy, setSortBy] = useState('best');
  const [filterText, setFilterText] = useState('');
  const [hiddenSources, setHiddenSources] = useState(new Set());
  const [result, setResult] = useState(null);
  const [today, setToday] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [picked, setPicked] = useState({});
  const [progress, setProgress] = useState({});
  const [summary, setSummary] = useState('');
  const [sent, setSent] = useState(() => load(SENT_KEY, {}));
  const [sentEmails, setSentEmails] = useState(() => load(SENT_EMAILS_KEY, {}));
  const [hideSent, setHideSent] = useState(false);
  const stopRequested = useRef(false);

  const setKeywords = (list) => {
    setKeywordsState(list);
    save(keywordKey(profile.id), sameList(list, profile.keywords) ? undefined : list);
  };
  const setExclude = (list) => {
    setExcludeState(list);
    save(excludeKey(profile.id), sameList(list, defaultExclude) ? undefined : list);
  };
  const setSearchDescription = (value) => {
    setSearchDescriptionState(value);
    save(descriptionsKey(profile.id), value || undefined);
  };
  const setMaxExperience = (value) => {
    setMaxExperienceState(value);
    save(EXPERIENCE_KEY, value);
  };

  const maxYears = maxExperience === 'any' ? null : Number(maxExperience);
  const maxAge = postedWithin === 'any' ? null : Number(postedWithin);
  const emailOf = (job) => picked[job.id] ?? job.email;
  const recruiterEmailed = (job) => sentEmails[emailOf(job).toLowerCase()];
  const allJobs = result?.jobs ?? [];
  const query = filterText.trim().toLowerCase();

  const passesFilters = (job) => (!hideSent || !sent[job.id])
    && withinExperience(job, maxYears)
    && (!freshersOnly || job.fresher)
    && (maxAge === null || (ageInDays(job, today) ?? 0) <= maxAge)
    && !hiddenSources.has(job.source)
    && (!query || `${job.title} ${job.company} ${job.location} ${job.email}`.toLowerCase().includes(query));
  const jobs = allJobs.filter(passesFilters).sort(SORTS[sortBy](today));
  const hiddenCount = allJobs.length - jobs.length;
  const tooExperienced = allJobs.filter((job) => !withinExperience(job, maxYears)).length;
  const selectable = jobs.filter((job) => emailOf(job) && !sent[job.id]);
  const chosen = selectable.filter((job) => selected.has(job.id));
  const shownPerRecruiter = new Map();
  for (const job of jobs) {
    const address = emailOf(job).toLowerCase();
    if (address) shownPerRecruiter.set(address, (shownPerRecruiter.get(address) ?? 0) + 1);
  }

  /** The best job of each recruiter whose title matched, that fits the experience, is recent and was not applied to. */
  const preselect = (list, day) => {
    const ids = new Set();
    const recruiters = new Set();
    for (const job of [...list].sort(SORTS.best(day))) {
      const address = job.email.toLowerCase();
      if (!address || job.matchedIn !== 'title' || isCurrentEmployer(job) || sent[job.id] || sentEmails[address]
        || !withinExperience(job, maxYears) || (ageInDays(job, day) ?? 0) > STALE_DAYS || recruiters.has(address)) continue;
      recruiters.add(address);
      ids.add(job.id);
    }
    return ids;
  };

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
      const data = await findJobs(profile.id, keywords, { exclude, searchDescription });
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      setResult(data);
      setToday(day);
      setPicked({});
      setSelected(preselect(data.jobs, day));
    } catch (searchError) {
      setError(searchError.message);
    } finally {
      setBusy('');
    }
  };

  const markSent = (job, manual = false) => {
    const date = new Date().toLocaleDateString('en-CA');
    setSent((previous) => {
      const next = { ...previous, [job.id]: { date, manual } };
      save(SENT_KEY, next);
      return next;
    });
    const address = emailOf(job).toLowerCase();
    if (!address) return;
    setSentEmails((previous) => {
      const next = { ...previous, [address]: date };
      save(SENT_EMAILS_KEY, next);
      return next;
    });
  };

  const apply = async () => {
    stopRequested.current = false;
    setBusy('sending');
    setError('');
    setSummary('');
    setProgress({});
    let sentCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    // One email per recruiter in a batch: three postings by the same company would otherwise look like spam.
    const emailedNow = new Set();
    for (const job of chosen) {
      if (stopRequested.current) break;
      const address = emailOf(job).toLowerCase();
      if (emailedNow.has(address)) {
        skippedCount += 1;
        setProgress((previous) => ({ ...previous, [job.id]: { text: 'Skipped: this recruiter was just emailed for another job' } }));
        continue;
      }
      if (sentCount + failedCount > 0) await wait(DELAY_MS);
      setProgress((previous) => ({ ...previous, [job.id]: { text: 'Sending…' } }));
      try {
        await sendEmail({ to: emailOf(job), subject: subjectForJob(job), text: body, profile: profile.id }, accessKey);
        sentCount += 1;
        emailedNow.add(address);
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
    const parts = [`${sentCount} sent`, `${failedCount} failed`];
    if (skippedCount) parts.push(`${skippedCount} skipped (same recruiter)`);
    const notAttempted = chosen.length - sentCount - failedCount - skippedCount;
    if (notAttempted) parts.push(`${notAttempted} not attempted`);
    setSummary(`${parts.join(', ')}.`);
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

  const toggleSource = (name) => setHiddenSources((previous) => {
    const next = new Set(previous);
    if (!next.delete(name)) next.add(name);
    return next;
  });

  const showAll = () => {
    setMaxExperience('any');
    setFreshersOnly(false);
    setPostedWithin('any');
    setFilterText('');
    setHiddenSources(new Set());
    setHideSent(false);
  };

  /** What the Status column says about a job: { text, tone }. */
  const statusOf = (job) => {
    if (progress[job.id]) return { text: progress[job.id].text, tone: progress[job.id].failed ? 'text-error' : '' };
    if (sent[job.id]) return { text: `${sent[job.id].manual ? 'Opened in Gmail' : 'Sent'} ${formatDate(sent[job.id].date ?? sent[job.id])}`, tone: 'text-success' };
    if (job.emailError) return { text: 'Could not read posting', tone: 'text-error' };
    if (!emailOf(job)) return { text: job.applyUrl ? 'Apply on the company site' : 'No email, apply on site', tone: '' };
    if (isCurrentEmployer(job)) return { text: 'Current employer', tone: '' };
    if (recruiterEmailed(job)) return { text: `Recruiter emailed ${formatDate(recruiterEmailed(job))} for another job`, tone: 'text-warning' };
    const others = (shownPerRecruiter.get(emailOf(job).toLowerCase()) ?? 1) - 1;
    if ((ageInDays(job, today) ?? 0) > STALE_DAYS) return { text: 'Ready · posted over six months ago', tone: '' };
    if (others > 0) return { text: `Ready · same recruiter as ${others} other ${others === 1 ? 'job' : 'jobs'}`, tone: '' };
    return { text: 'Ready', tone: '' };
  };

  const exportCsv = () => {
    const rows = [['Source', 'Job', 'Company', 'Location', 'Experience', 'Fresher', 'Recruiter email', 'Other emails',
      'Posted', 'Closes', 'Walk-in', 'Matched in', 'Keywords', 'Link', 'Status']];
    for (const job of jobs) {
      rows.push([job.source, job.title, job.company, job.location, job.experience, job.fresher ? 'Yes' : '',
        emailOf(job), job.emails.filter((email) => email !== emailOf(job)).join(' '), job.postedDate, job.closingDate,
        job.walkIn ? job.walkInDate || 'Yes' : '', job.matchedIn, job.matchedKeywords.join(', '), job.applyUrl ?? job.url,
        statusOf(job).text]);
    }
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    // The byte order mark makes Excel read the file as UTF-8.
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `${profile.id}-jobs-${today}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const withEmail = allJobs.filter((job) => job.email).length;
  const freshers = allJobs.filter((job) => job.fresher).length;
  const sourceNames = result?.sources.map((source) => source.name) ?? SOURCES;
  const disabled = Boolean(busy);
  const automateButton = busy === 'sending'
    ? (
      <button type="button" className="btn btn-secondary" onClick={() => { stopRequested.current = true; }}>
        <Square size={16} /> Stop sending
      </button>
    )
    : (
      <button type="button" className="btn btn-primary" onClick={apply} disabled={!automateReady || !canSend || disabled || chosen.length === 0}>
        <Zap size={18} /> Automate send {chosen.length} {chosen.length === 1 ? 'application' : 'applications'}
      </button>
    );

  return (
    <section className="glass-panel delay-300 automation-panel">
      <div className="panel-title finder-title">
        <Terminal size={24} />
        <h2>Find {profile.title} Jobs</h2>
        <div className="finder-actions">
          <button type="button" className="btn btn-primary" onClick={search} disabled={disabled}>
            <Search size={18} />
            {busy === 'searching' ? 'Searching…' : 'Find Jobs'}
          </button>
          {automateButton}
        </div>
      </div>

      <p className="help-text">
        Searches every open listing on <strong>Infopark</strong>, <strong>Technopark</strong> and <strong>Cyberpark</strong> for
        job titles containing a keyword below, leaving out senior, lead and manager roles and titles with an excluded word.
        Each posting is read for the recruiter's email and the experience it asks for. The best job of each recruiter that
        fits your experience is selected, leaving out postings older than six months; nothing is sent until you press send.
      </p>

      <div className="form-group keyword-group">
        <div className="keyword-label">
          <label htmlFor={`keywords-${profile.id}`}>Keywords</label>
          {!sameList(keywords, profile.keywords) && (
            <button type="button" className="link-button" onClick={() => setKeywords(profile.keywords)} disabled={disabled}>
              <RotateCcw size={14} /> Reset
            </button>
          )}
        </div>
        <ChipInput
          id={`keywords-${profile.id}`}
          label="Add a keyword"
          items={keywords}
          onChange={setKeywords}
          parse={parseWords}
          separators={/[,;\n]/}
          disabled={disabled}
          placeholder="e.g. qa, test engineer"
        />
      </div>

      <div className="form-group keyword-group">
        <div className="keyword-label">
          <label htmlFor={`exclude-${profile.id}`}>Leave out titles with</label>
          {!sameList(exclude, defaultExclude) && (
            <button type="button" className="link-button" onClick={() => setExclude(defaultExclude)} disabled={disabled}>
              <RotateCcw size={14} /> Reset
            </button>
          )}
        </div>
        <ChipInput
          id={`exclude-${profile.id}`}
          label="Add a word to leave out"
          items={exclude}
          onChange={setExclude}
          parse={parseWords}
          separators={/[,;\n]/}
          disabled={disabled}
          placeholder="e.g. sales, civil"
        />
      </div>

      <label className="inline-check search-option">
        <input
          type="checkbox"
          checked={searchDescription}
          disabled={disabled}
          onChange={(event) => setSearchDescription(event.target.checked)}
        />
        <span>
          Also search job descriptions: finds jobs with a general title, such as “Trainee”, whose description names at
          least two of your keywords. They are listed after title matches and are not selected for you.
          {!IS_STATIC && ' The first search reads every posting and takes longer.'}
        </span>
      </label>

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
                  : `${allJobs.filter((job) => job.source === source.name).length} ${allJobs.filter((job) => job.source === source.name).length === 1 ? 'match' : 'matches'} in ${source.scanned} listings`}
              </span>
            ))}
            {allJobs.length > 0 && (
              <span className="source-summary">
                {withEmail} of {allJobs.length} with a recruiter email, {freshers} open to freshers
              </span>
            )}
            {IS_STATIC && <span className="source-summary">Job list updated {new Date(result.updatedAt).toLocaleString('en-IN')}</span>}
          </p>
        )}
      </div>

      {result && allJobs.length === 0 && (
        <p className="empty-state">No open jobs match these keywords right now. Try other keywords, search descriptions too, or check again in a day or two.</p>
      )}
      {!result && !busy && !error && <p className="empty-state">Press “Find Jobs” to see today’s matches.</p>}

      {allJobs.length > 0 && (
        <>
          <div className="filter-bar">
            <label className="filter-field">
              <span>Experience asked</span>
              <select className="email-select" value={maxExperience} onChange={(event) => setMaxExperience(event.target.value)} disabled={disabled}>
                {EXPERIENCE_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </select>
            </label>
            <label className="filter-field">
              <span>Sort by</span>
              <select className="email-select" value={sortBy} onChange={(event) => setSortBy(event.target.value)} disabled={disabled}>
                <option value="best">Best match</option>
                <option value="newest">Newest</option>
                <option value="closing">Closing soon</option>
              </select>
            </label>
            <label className="filter-field">
              <span>Posted</span>
              <select className="email-select" value={postedWithin} onChange={(event) => setPostedWithin(event.target.value)} disabled={disabled}>
                {AGE_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </select>
            </label>
            <label className="filter-field filter-search">
              <span>Filter</span>
              <input
                type="search"
                className="form-control"
                placeholder="Title, company, place or email"
                value={filterText}
                onChange={(event) => setFilterText(event.target.value)}
              />
            </label>
          </div>
          <div className="filter-bar">
            {SOURCES.filter((name) => allJobs.some((job) => job.source === name)).map((name) => (
              <button
                key={name}
                type="button"
                className={`source-toggle source-tag ${name.toLowerCase()} ${hiddenSources.has(name) ? 'is-off' : ''}`}
                aria-pressed={!hiddenSources.has(name)}
                onClick={() => toggleSource(name)}
              >
                {name} {allJobs.filter((job) => job.source === name).length}
              </button>
            ))}
            <label className="inline-check">
              <input type="checkbox" checked={freshersOnly} onChange={(event) => setFreshersOnly(event.target.checked)} />
              Only fresher and internship roles
            </label>
            <label className="inline-check">
              <input type="checkbox" checked={hideSent} onChange={(event) => setHideSent(event.target.checked)} />
              Hide jobs I have applied to
            </label>
            <button type="button" className="link-button export-button" onClick={exportCsv} disabled={jobs.length === 0}>
              <Download size={14} /> Export {jobs.length} to CSV
            </button>
          </div>
          {hiddenCount > 0 && (
            <p className="help-text">
              Showing {jobs.length} of {allJobs.length} jobs
              {tooExperienced > 0 && maxYears !== null && `; ${tooExperienced} ask for more than ${maxYears} ${maxYears === 1 ? 'year' : 'years'} of experience`}.{' '}
              <button type="button" className="link-button" onClick={showAll}>Show all</button>
            </p>
          )}

          <div className="table-wrap">
            <table className="jobs-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all jobs"
                      checked={selectable.length > 0 && chosen.length === selectable.length}
                      disabled={disabled || selectable.length === 0}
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
                {jobs.map((job) => {
                  const status = statusOf(job);
                  const meta = [
                    job.experience && `Experience: ${job.experience}`,
                    job.location,
                    job.postedDate && `Posted ${formatDate(job.postedDate)}`,
                  ].filter(Boolean);
                  return (
                    <tr key={job.id} className={job.matchedIn === 'description' ? 'is-description-match' : ''}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${job.title} at ${job.company}`}
                          checked={chosen.includes(job)}
                          disabled={disabled || !selectable.includes(job)}
                          onChange={() => toggle(job.id)}
                        />
                      </td>
                      <td><span className={`source-tag ${job.source.toLowerCase()}`}>{job.source}</span></td>
                      <td>
                        <a href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
                        {(job.fresher || job.walkIn || job.matchedIn === 'description') && (
                          <div className="job-badges">
                            {job.internship && <span className="badge badge-fresher">Internship</span>}
                            {job.fresher && !job.internship && <span className="badge badge-fresher">Fresher</span>}
                            {job.walkIn && <span className="badge badge-walkin">Walk-in{job.walkInDate ? ` ${formatDate(job.walkInDate)}` : ''}</span>}
                            {job.matchedIn === 'description' && <span className="badge badge-description">Keywords in description</span>}
                          </div>
                        )}
                        {meta.length > 0 && <div className="job-experience">{meta.join(' · ')}</div>}
                        {job.matchedKeywords.length > 0 && <div className="job-experience">Matched: {job.matchedKeywords.join(', ')}</div>}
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
                              disabled={disabled}
                              onChange={(event) => setPicked((previous) => ({ ...previous, [job.id]: event.target.value }))}
                            >
                              {job.emails.map((email) => <option key={email} value={email}>{email}</option>)}
                            </select>
                          )
                          : (job.email || '—')}
                      </td>
                      <td className="nowrap">{formatDate(job.closingDate)}</td>
                      <td><span className={status.tone}>{status.text}</span></td>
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
                          : <a href={job.applyUrl ?? job.url} target="_blank" rel="noreferrer">Apply on site</a>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {jobs.length === 0 && <p className="empty-state">No jobs pass these filters. <button type="button" className="link-button" onClick={showAll}>Show all</button></p>}
          </div>

          <div className="send-bar">
            {automateButton}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={disabled || chosen.length === 0}
              onClick={() => onAddRecipients(chosen.map((job) => ({ email: emailOf(job), job })))}
            >
              <UserPlus size={18} /> Add {chosen.length} to recipients
            </button>
            <span className="help-text" role="status">{summary}</span>
          </div>
          <p className="help-text">
            <strong>Automate send</strong> emails each selected recruiter from {SENDER.email}, with the message above,
            the subject shown under the job, and <strong>{profile.resumeName}</strong> attached. A recruiter is emailed
            once per batch, even when several of their jobs are selected. Only jobs shown with the filters above are sent.
            <strong> Open in Gmail</strong> lets you check and send one yourself.
            {!automateReady && ' Automate send is not set up on this site yet; see the note at the top.'}
          </p>
        </>
      )}
    </section>
  );
}
