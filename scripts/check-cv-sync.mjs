// Compares the LaTeX CV (kilianpdrx/CV_Kilian, cv.tex) with the portfolio data.
// The CV is a one-page summary, so the portfolio may hold more: the check makes sure
// every CV entry exists here with the same organisation, years and links.
//
// Usage: node scripts/check-cv-sync.mjs [path/to/cv.tex]
//   default: $CV_TEX, else ../CV_Kilian/cv.tex
// Exit code 1 on errors (facts that disagree). Warnings (wording) never fail.
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

// CV "Academic projects" entries have no shared key with the project files: map them here.
const CV_PROJECTS = {
  'Multi-plane spatial light modulation': 'PDS_lasers',
  'Electrode optimization for high-Q resonators': 'PDS_hylab',
  'Autonomous mobile robot': 'carrie',
};

const SECTIONS = {
  'Professional experience': 'work',
  Education: 'education',
  'Associative experience': 'volunteer',
};

const cvPath = process.argv[2] ?? process.env.CV_TEX ?? '../CV_Kilian/cv.tex';
if (!existsSync(cvPath)) {
  console.error(`cv.tex not found at ${cvPath}. Pass its path as an argument or set CV_TEX.`);
  process.exit(2);
}
const tex = readFileSync(cvPath, 'utf8').replace(/(?<!\\)%.*$/gm, '');
const bio = JSON.parse(readFileSync('src/data/bio.json', 'utf8'));

const errors = [];
const warnings = [];

// ---------- LaTeX helpers ----------

// Reads `count` brace groups starting at `index`; returns [args, endIndex].
function readArgs(source, index, count) {
  const args = [];
  let i = index;
  while (args.length < count) {
    while (/\s/.test(source[i])) i++;
    if (source[i] !== '{') return [null, i];
    let depth = 0;
    const start = i + 1;
    for (; i < source.length; i++) {
      if (source[i] === '\\') { i++; continue; }
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) break;
    }
    args.push(source.slice(start, i));
    i++;
  }
  return [args, i];
}

function* commands(source, name, count) {
  const re = new RegExp(`\\\\${name}(?![a-zA-Z])`, 'g');
  for (const match of source.matchAll(re)) {
    const [args] = readArgs(source, match.index + match[0].length, count);
    if (args) yield args;
  }
}

const urlsIn = (source) => [...commands(source, 'href', 2)].map(([url]) => url);

function plain(source) {
  let text = source;
  for (const [url, label] of commands(source, 'href', 2)) text = text.replace(`\\href{${url}}{${label}}`, label);
  return text
    .replace(/\\sep\b/g, '|')
    .replace(/\\(?:fa[A-Za-z]+\*?)\s*/g, '')
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/---?/g, '–')
    .replace(/\\[a-zA-Z]+\*?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- comparison helpers ----------

const norm = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const host = (url) => new URL(url).hostname.replace(/^www\./, '');
const baseDomain = (url) => host(url).split('.').slice(-2).join('.');
const normUrl = (url) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '').toLowerCase();

const now = new Date();
const year = (iso) => (iso === 'Present' ? now.getFullYear() : Number(iso.slice(0, 4)));
const isOngoing = (iso) => iso === 'Present' || new Date(iso) >= now;
const months = (a, b) => (new Date(b) - new Date(a)) / (30.44 * 24 * 3600 * 1000);

// "Lausanne, CH | 2024 – Today" / "2026 (6 months)" / "2022 – 2024"
function parseDates(text) {
  const match = text.match(/(\d{4})(?:\s*–\s*(\d{4}|Today|Present))?(?:\s*\((\d+)\s*months?\))?/i);
  if (!match) return null;
  const [, start, end, duration] = match;
  return {
    start: Number(start),
    end: end === undefined ? Number(start) : /^\d/.test(end) ? Number(end) : 'ongoing',
    duration: duration && Number(duration),
  };
}

function datesMatch(cv, entries) {
  const start = Math.min(...entries.map((e) => year(e.startDate)));
  const end = Math.max(...entries.map((e) => year(e.endDate)));
  const ongoing = entries.some((e) => isOngoing(e.endDate));
  if (cv.end === 'ongoing') return start === cv.start && ongoing;
  // A single year ("2026 (6 months)") only has to fall inside the portfolio range
  if (cv.start === cv.end) return cv.start >= start && cv.start <= end;
  return start === cv.start && end === cv.end;
}

const range = (entries) => entries.map((e) => `${e.startDate} → ${e.endDate}`).join(', ');

// Loose word overlap, so "Design and assemble" ≈ "Designed and assembled"
const stems = (text) => new Set(norm(text).split(' ').filter((w) => w.length > 2).map((w) => w.slice(0, 5)));
function similarity(a, b) {
  const [x, y] = [stems(a), stems(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(1, Math.min(x.size, y.size));
}

// ---------- sections ----------

function section(title) {
  const re = new RegExp(`\\\\section\\{${title.replace(/[&]/g, '\\\\&')}\\}([\\s\\S]*?)(?=\\\\section\\{|\\\\end\\{document\\})`);
  return tex.match(re)?.[1] ?? '';
}

function cvEntries(body) {
  const found = [];
  for (const [cmd, count] of [['entrybullet', 5], ['entry', 4], ['entryshort', 3]]) {
    for (const args of commands(body, cmd, count)) {
      found.push({ title: plain(args[0]), orgRaw: args[1], org: plain(args[1]), dates: plain(args[2]), items: args[4] });
    }
  }
  return found;
}

for (const [title, key] of Object.entries(SECTIONS)) {
  const body = section(title);
  if (!body) { errors.push(`CV section "${title}" not found`); continue; }

  for (const entry of cvEntries(body)) {
    const label = `${title} › ${entry.title} (${entry.org})`;
    const urls = urlsIn(entry.orgRaw);
    const pool = bio[key];
    const nameOf = (e) => e.company ?? e.institution;

    let candidates = urls.length
      ? pool.filter((e) => e.website && urls.some((u) => baseDomain(u) === baseDomain(e.website)))
      : pool.filter((e) => norm(nameOf(e)).includes(norm(entry.org)));
    if (!candidates.length) {
      errors.push(`${label}: no matching entry in bio.json "${key}"`);
      continue;
    }

    const dates = parseDates(entry.dates);
    if (!dates) {
      errors.push(`${label}: could not read the dates "${entry.dates}"`);
    } else {
      const single = candidates.filter((e) => datesMatch(dates, [e]));
      if (single.length) candidates = single;
      else if (!datesMatch(dates, candidates)) {
        errors.push(`${label}: CV says "${entry.dates}", portfolio says ${range(candidates)}`);
      }
      if (dates.duration && candidates.length === 1 && candidates[0].endDate !== 'Present') {
        const actual = months(candidates[0].startDate, candidates[0].endDate);
        if (Math.abs(actual - dates.duration) > 1) {
          warnings.push(`${label}: CV says ${dates.duration} months, portfolio dates span ${Math.round(actual)}`);
        }
      }
    }

    const site = candidates.find((e) => e.website)?.website;
    if (site && urls.length && !urls.some((u) => normUrl(u) === normUrl(site))) {
      warnings.push(`${label}: link ${urls.join(', ')} on the CV, ${site} on the portfolio`);
    }

    if (entry.items) {
      const highlights = candidates.flatMap((e) => e.highlights ?? []);
      for (const [, item] of entry.items.matchAll(/\\item\s+([\s\S]*?)(?=\\item|$)/g)) {
        const text = plain(item);
        const best = Math.max(0, ...highlights.map((h) => similarity(text, h)));
        if (best < 0.6) warnings.push(`${label}: CV bullet has no close match on the portfolio: "${text}"`);
      }
    }
  }
}

// ---------- projects ----------

const projectsBody = section('Academic projects');
for (const entry of cvEntries(projectsBody)) {
  const slug = CV_PROJECTS[entry.title];
  if (!slug) { errors.push(`Academic projects › "${entry.title}": add it to CV_PROJECTS in scripts/check-cv-sync.mjs`); continue; }
  const file = posix.join('src/content/projects', `${slug}.md`);
  if (!existsSync(file)) { errors.push(`Academic projects › "${entry.title}": ${file} does not exist`); continue; }
  if (!/^published:\s*true\s*$/m.test(readFileSync(file, 'utf8'))) {
    errors.push(`Academic projects › "${entry.title}": on the CV but ${file} has published: false`);
  }
}

// ---------- header ----------

const header = tex.match(/\\begin\{center\}([\s\S]*?)\\end\{center\}/)?.[1] ?? '';
const headerUrls = urlsIn(header);
const { basics } = bio;

if (!plain(header).includes(basics.name)) errors.push(`Header: name "${basics.name}" not found on the CV`);
if (!headerUrls.includes(`mailto:${basics.email}`)) errors.push(`Header: email ${basics.email} not found on the CV`);
for (const profile of basics.profiles) {
  if (!headerUrls.some((u) => normUrl(u) === normUrl(profile.url))) errors.push(`Header: ${profile.label} link ${profile.url} not found on the CV`);
}
const site = headerUrls.find((u) => /github\.io/.test(u));
if (site && normUrl(site) !== 'kilianpdrx.github.io') errors.push(`Header: portfolio link is ${site}`);

// Availability dates such as "June 2027" must be the same in both summaries
const MONTH = /(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}/g;
for (const [date] of plain(header).matchAll(MONTH)) {
  if (!basics.summary.includes(date)) errors.push(`Header: CV mentions "${date}", the portfolio summary does not`);
}

// ---------- languages ----------

const langRow = tex.match(/^\s*Languages\s*&(.*)\\\\/m)?.[1];
const langSkill = bio.skills.find((s) => s.name === 'Languages');
if (langRow && langSkill) {
  const cv = plain(langRow).split('|').map((s) => s.trim()).filter(Boolean).sort();
  const site = [...langSkill.keywords].sort();
  if (cv.join() !== site.join()) errors.push(`Languages: CV has ${cv.join(', ')}; portfolio has ${site.join(', ')}`);
}

// ---------- report ----------

console.log(`CV ↔ portfolio check (${cvPath})\n`);
for (const e of errors) console.log(`❌ ${e}`);
for (const w of warnings) console.log(`⚠️  ${w}`);
if (!errors.length && !warnings.length) console.log('✅ CV and portfolio agree.');
console.log(`\n${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
