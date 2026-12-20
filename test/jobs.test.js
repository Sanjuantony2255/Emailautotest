import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchKeywords } from '../shared/matching.js';
import { profiles } from '../shared/profiles.js';
import { parseCyberparkList, parseInfoparkEmails, parseInfoparkList, parseTechnoparkEmails, parseTechnoparkList } from '../server/jobs.js';

const matches = (title, profile) => matchKeywords(title, profiles[profile].keywords).length > 0;

test('matches whole words only', () => {
  assert.ok(matches('Software Tester (Fresher)', 'QA'));
  assert.ok(matches('QA/Test Engineer', 'QA'));
  assert.ok(!matches('Latest Contest Coordinator', 'QA'));
  assert.ok(!matches('Meaningful Content Writer', 'FullStack'));
});

test('treats spelling variants as the same keyword', () => {
  const titles = [
    'Full-Stack Developer', 'FULLSTACK Engineer', 'Front End Developer', 'Back-End Engineer',
    'React.js Developer', 'ReactJS Developer', 'NodeJS Engineer', 'Software Engineers',
  ];
  for (const title of titles) assert.ok(matches(title, 'FullStack'), title);
});

test('leaves out senior roles', () => {
  for (const title of ['Senior QA Engineer', 'Sr.QA Engineer', 'QA Lead', 'Test Manager']) {
    assert.ok(!matches(title, 'QA'), title);
  }
});

test('reads Infopark cards, ignoring the commented-out link', () => {
  const { jobs, lastPage } = parseInfoparkList(`
    <div class="company-area job-area">
      <p class="comp-name mb-1" title="QA &amp; Test Engineer"></p><p class="job-comp-name mb-0" title="Acme"></p>
      <img src="https://infopark.in/img/icons/location.svg"><span class="text-truncate"> Infopark Thrissur </span>
      <img src="https://infopark.in/img/icons/job.svg"><span> 1+ Years </span>
      <span>Created Date: 01-Dec-2026</span><span>End Date: 5-Jan-2027</span>
      <!--<a href="https://infopark.in/company-jobs/details/1/2">--><a href="https://infopark.in/jobs/acme/qa">Apply</a>
    </div><a href="https://infopark.in/companies-job?page=29">29</a>`);
  assert.equal(lastPage, 29);
  assert.deepEqual(jobs, [{
    id: 'infopark:jobs/acme/qa',
    source: 'Infopark',
    title: 'QA & Test Engineer',
    company: 'Acme',
    location: 'Infopark Thrissur',
    experience: '1+ Years',
    postedDate: '2026-12-01',
    closingDate: '2027-01-05',
    url: 'https://infopark.in/jobs/acme/qa',
  }]);
});

test('finds the recruiter email, not the park office email', () => {
  const office = '<a href="mailto:info@infopark.in">x</a>';
  assert.deepEqual(parseInfoparkEmails(`${office}<a href="mailto:hr@acme.com?subject=Hi">y</a>`), ['hr@acme.com']);
  assert.deepEqual(parseInfoparkEmails(`${office}<img src="logo@2x.png"><script src="lib@1.2.3"></script>`), []);
});

test('reads Technopark listings and emails', () => {
  const { jobs, lastPage } = parseTechnoparkList(JSON.stringify({
    last_page: 16,
    data: [{ id: 7, job_title: 'QA ', posted_date: '2026-12-01', closing_date: '2026-12-30', company: null }],
  }));
  assert.equal(lastPage, 16);
  assert.equal(jobs[0].company, 'Unknown');
  const page = JSON.stringify({ props: { jobListing: { contact_email: 'hr@acme.in' } } }).replaceAll('"', '&quot;');
  assert.deepEqual(parseTechnoparkEmails(`<div data-page="${page}">`), ['hr@acme.in']);
});

test('ranks the recruiter address above general ones, and reads hidden addresses', () => {
  const page = JSON.stringify({ props: { jobListing: {
    contact_email: '',
    job_description: '<p>Questions: info@acme.in. Send your CV to careers [at] acme [dot] in or payroll@acme.in</p>',
  } } }).replaceAll('"', '&quot;');
  assert.deepEqual(parseTechnoparkEmails(`<div data-page="${page}">`), ['careers@acme.in', 'info@acme.in', 'payroll@acme.in']);

  // Cloudflare email protection: "hr@acme.com" XOR-encoded with key 0x42.
  const hex = '42' + [...'hr@acme.com'].map((c) => (c.charCodeAt(0) ^ 0x42).toString(16).padStart(2, '0')).join('');
  assert.deepEqual(parseInfoparkEmails(`<a class="__cf_email__" data-cfemail="${hex}">[email&#160;protected]</a>`), ['hr@acme.com']);
});

test('reads Cyberpark listings with their recruiter address, skipping filled and old ones', () => {
  const now = Date.parse('2026-12-18T00:00:00Z');
  const job = (id, date, meta) => ({ id, date, link: `https://cyberparks.in/job/${id}/`, title: { rendered: 'QA &#8211; Tester' }, content: { rendered: '' }, meta });
  const { jobs } = parseCyberparkList(JSON.stringify([
    job(1, '2026-12-10T10:00:00', { _application: 'hr@lithos.com', _company_name: 'Lithos', _filled: 0 }),
    job(2, '2026-12-10T10:00:00', { _application: 'hr@filled.com', _company_name: 'Filled', _filled: 1 }),
    job(3, '2026-01-01T10:00:00', { _application: 'hr@old.com', _company_name: 'Old', _filled: 0 }),
  ]), now);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'QA – Tester');
  assert.equal(jobs[0].email, 'hr@lithos.com');
  assert.equal(jobs[0].postedDate, '2026-12-10');
});
