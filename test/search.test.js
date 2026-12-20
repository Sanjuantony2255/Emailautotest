import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jobFacts, matchJob, matchKeywords, parseExperience, relevance, withinExperience } from '../shared/matching.js';
import { profiles } from '../shared/profiles.js';
import { parseCyberparkList, parseInfoparkDetails, parseTechnoparkDetails, parseTechnoparkList, removeDuplicates } from '../server/jobs.js';

const matches = (title, profile) => matchKeywords(title, profiles[profile].keywords, profiles[profile].exclude).length > 0;
const technoparkPage = (listing) => `<div data-page="${JSON.stringify({ props: { jobListing: listing } }).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`;

test('finds entry-level developer roles that the old keywords missed', () => {
  for (const title of ['React.js & Next.js Intern', 'Angular Developer', 'Fresher Developer - PHP | Freshers',
    'Flutter Developer Trainee', 'Software Development .NET Internship', 'Jr. Full stack Developer (.NET + Angular)']) {
    assert.ok(matches(title, 'FullStack'), title);
  }
  for (const title of ['Associate Software Engineer', 'Graduate Engineer Trainee', 'Software Engineer Trainee']) {
    assert.ok(matches(title, 'AssociateSE'), title);
  }
  assert.ok(matches('Playwright Automation Engineer', 'QA'));
});

test('leaves out titles with an excluded word, and more senior roles', () => {
  assert.ok(!matches('Quality Analyst - Steel Detailing', 'QA'));
  assert.ok(!matches('Software Sales Executive', 'FullStack'));
  for (const title of ['Head of Engineering', 'Angular Expert', 'Director - Software Development']) {
    assert.ok(!matches(title, 'FullStack'), title);
  }
  assert.deepEqual(matchKeywords('QA Engineer', ['qa'], ['qa engineer']), []);
});

test('spelling variants: .NET, Jr., Next.js and Express.js', () => {
  assert.deepEqual(matchKeywords('ASP.NET Developer', ['dot net']), ['dot net']);
  assert.deepEqual(matchKeywords('Jr. QA Engineer', ['junior qa']), ['junior qa']);
  assert.deepEqual(matchKeywords('NextJS Developer', ['next.js']), ['next.js']);
  // The plain word "next" is not the framework.
  assert.equal(matchJob({ title: 'Trainee', text: 'next steps after the interview' }, ['next.js', 'react'], { searchDescription: true }), null);
});

test('searches descriptions only when asked, and needs two different keywords there', () => {
  const job = { title: 'Graduate Trainee', description: 'You will build React screens and a Node.js API.' };
  assert.equal(matchJob(job, ['react', 'node']), null);
  assert.deepEqual(matchJob(job, ['react', 'node'], { searchDescription: true }), { matchedKeywords: ['react', 'node'], matchedIn: 'description' });
  // "test", "tester" and "testing" are one keyword: a developer job that mentions unit testing is not a QA job.
  const developer = { title: 'Java Developer', description: 'Write unit tests and do testing of your code.' };
  assert.equal(matchJob(developer, ['test', 'tester', 'testing', 'qa'], { searchDescription: true }), null);
  // With a single keyword, one mention is enough.
  assert.equal(matchJob({ title: 'Engineer', description: 'Playwright suites' }, ['playwright'], { searchDescription: true }).matchedIn, 'description');
  // A title match always wins, and an excluded title never matches.
  assert.equal(matchJob({ title: 'QA Engineer', description: '' }, ['qa'], { searchDescription: true }).matchedIn, 'title');
  assert.equal(matchJob({ title: 'Sales Trainee', description: 'react node' }, ['react', 'node'], { exclude: ['sales'], searchDescription: true }), null);
});

test('reads the experience a posting asks for', () => {
  const minimum = (job) => jobFacts({ experience: '', ...job }).minExperience;
  assert.equal(minimum({ title: 'Java Developer (5+ years)' }), 5);
  assert.equal(minimum({ title: 'QA Automation Engineer (Playwright Mandatory)-3-5 years-Immediate joiners only' }), 3);
  assert.equal(minimum({ title: 'MERN STACK DEVELOPER(Exp:3+ years)' }), 3);
  assert.equal(minimum({ title: 'Software Test Engineer (Fresher)' }), 0);
  assert.equal(minimum({ title: 'Applied AI Engineer (Fresher) 7012032274' }), 0); // a phone number is not experience
  assert.equal(minimum({ title: 'Frontend Developer - 4 Openings', experience: '3+ Years' }), 3);
  assert.equal(minimum({ title: 'System Engineer', experience: '0.6 - 1 years' }), 0.6);
  assert.equal(minimum({ title: 'Software Testing | Freshers - 2026/2027 Batch' }), 0);
  assert.equal(minimum({ title: 'QA Engineer', experience: 'Not specified', description: 'We are looking for a QA Engineer with 2–3 years of experience across manual testing.' }), 2);
  assert.equal(minimum({ title: 'Developer', description: 'Designation: Developer\nExperience: 1–3 Years\nType: Full time' }), 1);
  assert.equal(minimum({ title: 'Developer', description: 'Our company has 15 years of experience in banking. Freshers can apply.' }), 0);
  assert.equal(minimum({ title: 'Developer', description: 'Founded in 2010, our company has 12 years of experience.' }), null);
  assert.equal(minimum({ title: 'Content Writer' }), null);

  assert.deepEqual(parseExperience('6 months to 1 year'), { min: 0.5, max: null });
  assert.deepEqual(parseExperience('0 – 3+years'), { min: 0, max: 3 });
  assert.equal(parseExperience('Not specified'), null);
  assert.equal(jobFacts({ title: 'Software Testing Trainee', experience: '' }).experience, 'Fresher');
  assert.equal(jobFacts({ title: 'Data Engineer', experience: '3-8' }).experience, '3–8 years');
  assert.ok(jobFacts({ title: 'Full Stack Developer Intern', experience: '' }).internship);

  assert.ok(withinExperience({ minExperience: 2 }, 2));
  assert.ok(!withinExperience({ minExperience: 3 }, 2));
  assert.ok(withinExperience({ minExperience: null }, 0)); // unknown is kept
  assert.ok(withinExperience({ minExperience: 8 }, null));
});

test('ranks title matches, fresher roles and recent jobs first', () => {
  const today = '2026-12-20';
  const base = { matchedIn: 'title', matchedKeywords: ['qa'], email: 'hr@a.com', postedDate: '2026-12-01', minExperience: null };
  assert.ok(relevance(base, today) > relevance({ ...base, matchedIn: 'description' }, today));
  assert.ok(relevance({ ...base, fresher: true }, today) > relevance(base, today));
  assert.ok(relevance({ ...base, postedDate: '2026-12-19' }, today) > relevance(base, today));
  assert.ok(relevance(base, today) > relevance({ ...base, email: '' }, today));
});

test('reads Technopark descriptions, whose HTML is escaped twice, for mailto links and experience', () => {
  const details = parseTechnoparkDetails(technoparkPage({
    contact_email: '',
    job_description: '&lt;p&gt;&lt;strong&gt;Experience:&lt;/strong&gt; 0-1 Years&lt;/p&gt;&lt;p&gt;Apply: &lt;a href="mailto:jobs@acme.in"&gt;click here&lt;/a&gt;&lt;/p&gt;',
    preferred_skills: '&lt;ul&gt;&lt;li&gt;Selenium &amp;amp; Playwright&lt;/li&gt;&lt;/ul&gt;',
  }));
  assert.deepEqual(details.emails, ['jobs@acme.in']);
  assert.match(details.description, /Experience: 0-1 Years/);
  assert.match(details.description, /Selenium & Playwright/);
  assert.doesNotMatch(details.description, /[<>]/);
});

test('reads Technopark walk-ins, and Infopark descriptions without the page menus', () => {
  const { jobs } = parseTechnoparkList(JSON.stringify({ data: [
    { id: 1, job_title: 'QA', is_walk_in: 1, walk_in_start_date: '2026-12-22', company: { company: 'Acme' } },
    { id: 2, job_title: 'Dev', is_walk_in: 0, company: { company: 'Acme' } },
  ] }));
  assert.equal(jobs[0].walkIn, true);
  assert.equal(jobs[0].walkInDate, '2026-12-22');
  assert.equal(jobs[1].walkIn, undefined);
  assert.equal(jobs[0].location, 'Technopark, Thiruvananthapuram');

  const page = `<nav>Companies Tenders Careers</nav><div class="border-box apply-box"><h2>QA Engineer</h2>
    <div class="job-description"><p>2+ years of experience in testing.</p><p>Mail <a href="mailto:hr@acme.com">hr@acme.com</a></p></div></div>
    <footer><a href="mailto:info@infopark.in">info@infopark.in</a></footer>`;
  const details = parseInfoparkDetails(page);
  assert.deepEqual(details.emails, ['hr@acme.com']);
  assert.match(details.description, /^QA Engineer\n2\+ years of experience in testing\./);
  assert.doesNotMatch(details.description, /Tenders|infopark/);
});

test('keeps a Cyberpark application link and location', () => {
  const now = Date.parse('2026-12-18T00:00:00Z');
  const { jobs } = parseCyberparkList(JSON.stringify([{
    id: 9, date: '2026-12-10T10:00:00', link: 'https://cyberparks.in/job/9/', title: { rendered: 'Software Tester Trainee' },
    content: { rendered: '<p>Freshers can apply.</p>' },
    meta: { _application: 'https://acme.com/careers', _company_name: 'Acme', _job_location: 'Govt Cyberpark, Calicut', _filled: 0 },
  }]), now);
  assert.equal(jobs[0].applyUrl, 'https://acme.com/careers');
  assert.equal(jobs[0].email, '');
  assert.equal(jobs[0].location, 'Govt Cyberpark, Calicut');
  assert.equal(jobs[0].description, 'Freshers can apply.');
});

test('of two copies of a job, keeps the one whose title matched', () => {
  const job = { title: 'QA Engineer', company: 'Acme', email: 'hr@acme.com' };
  const kept = removeDuplicates([{ ...job, id: 1, matchedIn: 'description' }, { ...job, id: 2, matchedIn: 'title' }, { ...job, id: 3, matchedIn: 'title' }]);
  assert.deepEqual(kept.map((item) => item.id), [2]);
});

test('ranks postings older than three months lower', () => {
  const today = '2026-12-20';
  const job = { matchedIn: 'title', matchedKeywords: ['qa'], email: 'hr@a.com', minExperience: null };
  assert.ok(relevance({ ...job, postedDate: '2026-12-01' }, today) > relevance({ ...job, postedDate: '2025-10-22' }, today));
});
