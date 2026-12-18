import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanCompany, cleanJobTitle, SENDER, subjectForJob } from '../shared/profiles.js';

test('the sender is the Gmail account the user chose', () => {
  assert.equal(SENDER.email, 'sanjuantony01@gmail.com');
});

test('builds the subject from the job title and company', () => {
  assert.equal(
    subjectForJob({ title: 'SOFTWARE TESTING TRAINEE', company: 'Softnotions Technologies (P) Ltd' }),
    'Application for Software Testing Trainee at Softnotions Technologies – Sanju Antony, MCA',
  );
  assert.equal(subjectForJob({ title: 'QA Engineer', company: 'Unknown' }), 'Application for QA Engineer – Sanju Antony, MCA');
});

test('drops batch, experience and location notes from titles, and legal suffixes from companies', () => {
  assert.equal(cleanJobTitle('Software Testing | Freshers - 2026/2027 Batch'), 'Software Testing');
  assert.equal(cleanJobTitle('Junior QA Tester (0-1 years)'), 'Junior QA Tester');
  assert.equal(cleanJobTitle('Software Engineer (Python Developer)'), 'Software Engineer (Python Developer)');
  assert.equal(cleanJobTitle('SDET - Kochi'), 'SDET');
  assert.equal(cleanJobTitle('QA ENGINEER - UI AUTOMATION'), 'QA Engineer - UI Automation');
  assert.equal(cleanCompany('iCodeBees Private Limited'), 'iCodeBees');
  assert.equal(cleanCompany('NDimensionZ Solutions Pvt. Ltd.'), 'NDimensionZ Solutions');
  assert.equal(cleanCompany('Acme LLP'), 'Acme');
});
