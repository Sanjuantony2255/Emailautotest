// Saves the jobs matching every profile to public/data/jobs.json for the static GitHub Pages site.
import fs from 'node:fs';
import { profiles } from '../shared/profiles.js';
import { searchJobs } from '../server/jobs.js';

const output = {};
for (const profile of Object.values(profiles)) {
  if (profile.keywords.length === 0) continue;
  const result = await searchJobs(profile.keywords);
  for (const source of result.sources) {
    const detail = source.error ? `FAILED: ${source.error}` : `${source.matched} of ${source.scanned} jobs`;
    console.log(`${profile.title} / ${source.name}: ${detail}`);
  }
  // Fail the build rather than replace a working site with an empty job list.
  if (result.sources.every((source) => source.error)) process.exit(1);
  output[profile.id] = result;
}
fs.mkdirSync('public/data', { recursive: true });
fs.writeFileSync('public/data/jobs.json', JSON.stringify(output));
