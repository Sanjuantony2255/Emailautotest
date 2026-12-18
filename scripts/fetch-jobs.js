// Saves every open job, with its recruiter addresses, to public/data/jobs.json for the static GitHub Pages
// site. The page filters it by keyword in the browser, so custom keywords work without a server.
import fs from 'node:fs';
import { searchJobs } from '../server/jobs.js';

const result = await searchJobs(null);
for (const source of result.sources) {
  const detail = source.error ? `FAILED: ${source.error}` : `${source.matched} open jobs of ${source.scanned} listings`;
  console.log(`${source.name}: ${detail}`);
}
const withEmail = result.jobs.filter((job) => job.email).length;
console.log(`${result.jobs.length} jobs, ${withEmail} with a recruiter email`);
// Fail the build rather than replace a working site with an empty job list.
if (result.sources.every((source) => source.error)) process.exit(1);

// Only what the page shows is kept, to keep the file small.
const jobs = result.jobs.map(({ id, source, title, company, experience, postedDate, closingDate, url, email, emails, emailError }) => ({
  id, source, title, company, experience, postedDate, closingDate, url, email, emails, ...(emailError ? { emailError } : {}),
}));
fs.mkdirSync('public/data', { recursive: true });
fs.writeFileSync('public/data/jobs.json', JSON.stringify({ jobs, sources: result.sources, updatedAt: result.updatedAt }));
