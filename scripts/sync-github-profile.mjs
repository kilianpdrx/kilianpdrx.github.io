// Updates the GitHub profile fields (bio, location, website, company) from src/data/bio.json.
//
// Usage:
//   node scripts/sync-github-profile.mjs --dry-run   print what would change, needs no token
//   GH_PROFILE_TOKEN=... node scripts/sync-github-profile.mjs
// The token needs the "Profile: Read and write" account permission.
import { readFileSync } from 'node:fs';

const OWNER = 'kilianpdrx';
const SITE = 'https://kilianpdrx.github.io';

const dryRun = process.argv.includes('--dry-run');
const token = process.env.GH_PROFILE_TOKEN;
if (!dryRun && !token) {
  console.error('GH_PROFILE_TOKEN is not set (use --dry-run to preview without it).');
  process.exit(2);
}

const bio = JSON.parse(readFileSync('src/data/bio.json', 'utf8'));
const { basics } = bio;
const now = new Date();
const current = (e) => e.endDate === 'Present' || new Date(e.endDate) >= now;
const country = new Intl.DisplayNames(['en'], { type: 'region' }).of(basics.location.countryCode);

const work = bio.work.filter(current);
const studies = bio.education.filter(current);
const headline = work.length ? `${work[0].position} @ ${work[0].company}` : null;

const profile = {
  bio: [basics.label, headline].filter(Boolean).join(' · ').slice(0, 160),
  location: `${basics.location.city}, ${country}`,
  blog: SITE,
  company: work[0]?.company ?? studies[0]?.institution ?? '',
};

async function api(path, options = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  if (!response.ok) throw new Error(`${options.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

const user = await api(`/users/${OWNER}`);
const changed = Object.fromEntries(Object.entries(profile).filter(([key, value]) => (user[key] ?? '') !== value));

console.log('Profile fields to update:', Object.keys(changed).length ? changed : 'none');
if (dryRun || !Object.keys(changed).length) process.exit(0);

await api('/user', { method: 'PATCH', body: JSON.stringify(changed) });
console.log('Profile updated.');
