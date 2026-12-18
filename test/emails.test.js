import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAddresses, findEmails, rankEmails, splitAddresses } from '../shared/emails.js';

test('splits a pasted list of addresses', () => {
  assert.deepEqual(
    splitAddresses('a@x.com, b@y.in;c@z.org\nRavi <ravi@acme.co.in>  mailto:d@w.com.'),
    ['a@x.com', 'b@y.in', 'c@z.org', 'Ravi', 'ravi@acme.co.in', 'd@w.com'],
  );
});

test('adds new addresses, rejecting invalid ones and duplicates', () => {
  const result = addAddresses(['hr@acme.com'], 'HR@acme.com, jobs@beta.in, nope, x@y');
  assert.deepEqual(result.list, ['hr@acme.com', 'jobs@beta.in']);
  assert.deepEqual(result.invalid, ['x@y']);
  assert.deepEqual(addAddresses([], 'nope').invalid, ['nope']);
  assert.equal(result.duplicates, 1);
});

test('finds obfuscated addresses and ignores look-alikes', () => {
  assert.deepEqual(findEmails('Mail hr(at)acme.com or jobs [at] beta [dot] co [dot] in or talent&#64;gamma.io'), [
    'hr@acme.com', 'jobs@beta.co.in', 'talent@gamma.io',
  ]);
  assert.deepEqual(findEmails('logo@2x.png bootstrap-icons@1.11.3 noreply@acme.com info@infopark.in you@example.com'), []);
});

test('prefers the dedicated contact field, then HR addresses, then people, then general ones', () => {
  assert.deepEqual(rankEmails([['', 3], ['info@a.com sales@a.com deepa@a.com hr@a.com', 1]]), [
    'hr@a.com', 'deepa@a.com', 'info@a.com', 'sales@a.com',
  ]);
  assert.deepEqual(rankEmails([['ankita@a.com', 3], ['careers@a.com', 1]]), ['ankita@a.com', 'careers@a.com']);
});
