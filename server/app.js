import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import nodemailer from 'nodemailer';
import { EMAIL, splitAddresses } from '../shared/emails.js';
import { profiles, SENDER } from '../shared/profiles.js';
import { SOURCE_NAMES, searchJobs } from './jobs.js';

const MAX_RECIPIENTS = 10;
const MAX_KEYWORDS = 40;

/** A comma-separated list typed on the page: "qa, test engineer". */
function wordsFrom(query) {
  const words = String(query ?? '').split(',').map((word) => word.trim().slice(0, 50)).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_KEYWORDS);
}

/** Custom keywords typed on the page. Falls back to the profile's own list. */
function keywordsFrom(query, profile) {
  const custom = wordsFrom(query);
  return custom.length > 0 ? custom : profile.keywords;
}

/** Words that rule out a title. An empty list sent by the page means none; no list means the profile's own. */
function excludeFrom(query, profile) {
  return Object.hasOwn(query, 'exclude') ? wordsFrom(query.exclude) : (profile.exclude ?? []);
}

/** Reads a setting, forgiving the spaces and quotes that often come along when pasting into a dashboard. */
function setting(name) {
  return (process.env[name] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}

const isDeployed = () => Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');

function missingSettings() {
  const names = ['GMAIL_ADDRESS', 'GMAIL_APP_PASSWORD'];
  if (isDeployed()) names.push('APP_ACCESS_KEY');
  return names.filter((name) => !setting(name));
}

function gmail() {
  return nodemailer.createTransport({
    service: 'gmail',
    // Google displays app passwords in groups of four; the spaces are not part of the password.
    auth: { user: setting('GMAIL_ADDRESS'), pass: setting('GMAIL_APP_PASSWORD').replace(/\s+/g, '') },
    // Give up well before the 60 second limit of the hosting platform.
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
}

const gmailMailer = {
  send: (message) => gmail().sendMail(message),
  verify: () => gmail().verify(),
};

/** 503 means every further email would fail too, so the page stops a batch instead of retrying. */
function reportMailError(error, res) {
  console.error('Email failed:', error);
  if (error.code === 'EAUTH') {
    return res.status(503).json({ error: 'Gmail rejected the sign-in. Check GMAIL_ADDRESS, and use an App Password rather than your login password.' });
  }
  if (['ETIMEDOUT', 'ECONNECTION', 'EDNS', 'ESOCKET', 'ECONNREFUSED'].includes(error.code)) {
    return res.status(503).json({ error: 'Could not connect to Gmail. Try again in a minute.' });
  }
  return res.status(502).json({ error: 'Gmail could not send this email. See the server log for details.' });
}

function keysMatch(given, expected) {
  const hash = (value) => crypto.createHash('sha256').update(String(value ?? '')).digest();
  return crypto.timingSafeEqual(hash(given), hash(expected));
}

/** Sending is open on your own machine; once deployed it needs APP_ACCESS_KEY, or strangers could use your Gmail. */
function requireAccessKey(req, res, next) {
  const expected = setting('APP_ACCESS_KEY');
  if (expected) {
    // The browser URL-encodes the key because headers cannot carry every character.
    if (keysMatch(req.get('x-access-key'), encodeURIComponent(expected))) return next();
    return res.status(401).json({ error: 'Wrong or missing access key.' });
  }
  if (isDeployed()) {
    return res.status(503).json({ error: 'Sending is off: set APP_ACCESS_KEY in the deployment settings first.' });
  }
  return next();
}

function requireGmail(req, res, next) {
  const missing = missingSettings();
  if (missing.length === 0) return next();
  return res.status(503).json({ error: `Gmail is not set up: add ${missing.join(' and ')}.` });
}

export function createApp({ mailer = gmailMailer, search = searchJobs } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/status', (req, res) => {
    res.set('Cache-Control', 'no-store').json({
      missingSettings: missingSettings(),
      accessKeyRequired: setting('APP_ACCESS_KEY') !== '',
      sender: setting('GMAIL_ADDRESS'),
    });
  });

  app.get('/api/jobs', async (req, res) => {
    const id = String(req.query.profile ?? '');
    const profile = Object.hasOwn(profiles, id) ? profiles[id] : null;
    if (!profile || profile.keywords.length === 0) {
      return res.status(400).json({ error: 'Unknown job profile.' });
    }
    const result = await search(keywordsFrom(req.query.keywords, profile), {
      exclude: excludeFrom(req.query, profile),
      searchDescription: req.query.descriptions === '1',
    });
    if (result.sources.every((source) => source.error)) {
      return res.status(502).json({ error: `None of the job sites (${SOURCE_NAMES.join(', ')}) could be reached. Try again in a minute.` });
    }
    const complete = result.sources.every((source) => !source.error);
    // Descriptions are only needed for matching; leaving them out keeps the response small.
    const jobs = result.jobs.map(({ description, ...job }) => job); // eslint-disable-line no-unused-vars
    res.set('Cache-Control', complete ? 'public, max-age=0, s-maxage=600' : 'no-store').json({ ...result, jobs });
  });

  app.post('/api/verify-email', requireAccessKey, requireGmail, async (req, res) => {
    try {
      await mailer.verify();
      res.json({ message: 'Gmail is connected.' });
    } catch (error) {
      reportMailError(error, res);
    }
  });

  app.post('/api/send-email', requireAccessKey, requireGmail, express.json(), async (req, res) => {
    const { to, subject, text, profile: id } = req.body ?? {};
    const profile = Object.hasOwn(profiles, String(id)) ? profiles[id] : null;
    if (!profile) return res.status(400).json({ error: 'Unknown profile.' });

    const recipients = Array.isArray(to) ? to.map(String) : splitAddresses(to);
    const invalid = recipients.filter((address) => !EMAIL.test(address));
    if (recipients.length === 0) return res.status(400).json({ error: 'Enter at least one email address.' });
    if (invalid.length > 0) return res.status(400).json({ error: `Not a valid email address: ${invalid.join(', ')}` });
    if (recipients.length > MAX_RECIPIENTS) return res.status(400).json({ error: `At most ${MAX_RECIPIENTS} recipients per email.` });
    if (typeof subject !== 'string' || !subject.trim()) return res.status(400).json({ error: 'The subject is empty.' });
    if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'The message is empty.' });

    // The file comes from the profile, never from the request, so no other file can be attached.
    const attachment = path.join(process.cwd(), 'public', profile.resumeName);
    const hasAttachment = fs.existsSync(attachment);
    if (!hasAttachment && !profile.attachmentOptional) {
      return res.status(500).json({ error: `Attachment "${profile.resumeName}" is missing from the public folder.` });
    }

    try {
      await mailer.send({
        from: { name: SENDER.name, address: setting('GMAIL_ADDRESS') },
        to: recipients,
        subject: subject.trim(),
        text,
        attachments: hasAttachment
          ? [{ filename: profile.resumeName, path: attachment, contentType: 'application/pdf' }]
          : [],
      });
      res.json({ message: 'Email sent.' });
    } catch (error) {
      reportMailError(error, res);
    }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'Invalid request.' });
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
