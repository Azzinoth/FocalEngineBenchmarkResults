'use strict';

/* ============================================================================
   Results page

   The page has no list of applications, suites or values, it shows what it finds in reports.
   Format of a report is described in Report/ReportFormat.md of the benchmark repo.

   tools/build_index.py writes the files that the page reads:
   results/index.json                 list of applications
   results/<application>/index.json   { application, machines, commits, reports }, every report has "folder", its place in this repo

   Names used here:
   run     all reports of one commit on one machine, the page shows them together
   suite   one report of a run
   case    one row of a suite, it is found in other runs by its key, "<suite>/<case>"
============================================================================ */
const CONFIG = {
  // References are left out of the site (see _config.yml), so they are read straight from the repo.
  referencesBase: 'https://raw.githubusercontent.com/Azzinoth/FocalEngineBenchmarkResults/master/',
  maxCommits: 100,
};

// How to show values that many applications have. A report can change it, and describe its own values, with value_info.
const KNOWN_VALUES = {
  fps_avg: { title: 'Average FPS', unit: 'fps', better: 'higher', noise_pct: 4, about: 'Average frames per second' },
  frame_ms_p95: { title: 'p95 frame time', unit: 'ms', better: 'lower', noise_pct: 6, digits: 2, about: '95th percentile frame time, 95% of frames were faster' },
  frame_ms_median: { title: 'Median frame time', unit: 'ms', better: 'lower', noise_pct: 6, digits: 2, place: 'details' },
  load_ms: { title: 'Load time', unit: 'ms', better: 'lower', summary: 'median', noise_pct: 4 },
  time_ms: { title: 'Time', unit: 'ms', better: 'lower', summary: 'median', noise_pct: 15 },
  memory_mb: { title: 'Memory', unit: 'mb', better: 'lower', noise_pct: 4, about: 'Memory of the process, with memory of the graphics driver' },
  memory_start_mb: { title: 'Memory before loading', unit: 'mb', better: 'lower', noise_pct: 4, place: 'details' },
  memory_peak_mb: { title: 'Peak memory', unit: 'mb', better: 'lower', noise_pct: 4, place: 'details' },
  cpu_load_before_pct: { title: 'CPU load before', unit: 'percent', summary: 'max', place: 'details', about: 'Load of the machine right before the case, a busy machine gives worse values' },
  gpu_load_before_pct: { title: 'GPU load before', unit: 'percent', summary: 'max', place: 'details', about: 'Load of the machine right before the case, a busy machine gives worse values' },
};
const DEFAULT_VALUE = { unit: '', better: 'none', summary: 'mean', noise_pct: 5, place: 'table' };
const SUMMARY_TITLE = { mean: 'Average', median: 'Median', min: 'Smallest', max: 'Largest', last: 'Last' };
const BETTER_TITLE = { higher: 'Higher is better', lower: 'Lower is better' };
// An image with this name is shown with the name of its case only.
const DEFAULT_IMAGE_NAME = 'Screenshot';

/* ============================================================================
   Helpers
============================================================================ */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (sha) => sha.slice(0, 7);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let DATA = null;

const STATUS_LABEL = { passed: 'Passed', failed: 'Failed', none: 'Not run' };

function statusIcon(status) {
  switch (status) {
    case 'passed':
      return '<svg class="si si-passed" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.5"/><path d="M4.8 8.3l2.1 2.1 4.3-4.6"/></svg>';
    case 'failed':
      return '<svg class="si si-failed" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.5"/><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"/></svg>';
    default:
      return '<svg class="si si-none" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 8h6"/></svg>';
  }
}

// Each machine gets a color and a marker shape, so it is never told apart by color alone.
// There are 8 colors, --series-1 to --series-8 of style.css, and 8 shapes, so the first 8 machines differ in both.
// From the 9th machine on colors repeat, with the shape shifted by one, so a machine still has its own pair.
const SERIES_COUNT = 8;
const seriesColor = (i) => `var(--series-${(i % SERIES_COUNT) + 1})`;

function shapePath(i, cx, cy, s) {
  const k = (i + Math.floor(i / SERIES_COUNT)) % SERIES_COUNT;
  const points = (list) => `<polygon points="${list.map(([px, py]) => `${(cx + px * s).toFixed(2)},${(cy + py * s).toFixed(2)}`).join(' ')}"/>`;
  // Half of arm length and half of arm width of plus and cross.
  const a = 0.6, w = 0.23;
  const plus = [[-w, -a], [w, -a], [w, -w], [a, -w], [a, w], [w, w], [w, a], [-w, a], [-w, w], [-a, w], [-a, -w], [-w, -w]];
  switch (k) {
    case 0: return `<circle cx="${cx}" cy="${cy}" r="${s / 2}"/>`;
    case 1: return `<rect x="${cx - s * 0.43}" y="${cy - s * 0.43}" width="${s * 0.86}" height="${s * 0.86}" rx="1"/>`;
    case 2: return points([[0, -0.6], [0.6, 0], [0, 0.6], [-0.6, 0]]);
    case 3: return points([[0, -0.58], [0.6, 0.46], [-0.6, 0.46]]);
    case 4: return points([[0, 0.58], [0.6, -0.46], [-0.6, -0.46]]);
    case 5: return points(plus);
    case 6: return `<g transform="rotate(45 ${cx} ${cy})">${points(plus)}</g>`;
    default: return points([0, 1, 2, 3, 4].map((n) => [0.58 * Math.sin((n * 2 * Math.PI) / 5), -0.58 * Math.cos((n * 2 * Math.PI) / 5)]));
  }
}
function machineMark(i, size = 10) {
  return `<svg class="mk" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true" style="fill:${seriesColor(i)}">${shapePath(i, size / 2, size / 2, size - 1)}</svg>`;
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(iso) {
  const s = (new Date(iso) - new Date()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [u, n] of units) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return 'just now';
}
const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtDate = (iso) => dateFmt.format(new Date(iso));
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h} h ${m} min`;
  return s ? `${m} min ${s} s` : `${m} min`;
}
function fmtMs(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return fmtDur(ms / 1000);
}
// Megabytes, from 1024 on shown as gigabytes.
function fmtMemory(megabytes) {
  return megabytes < 1024 ? `${Math.round(megabytes)} MB` : `${(megabytes / 1024).toFixed(2)} GB`;
}
function joinList(items) {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/* ============================================================================
   Values
============================================================================ */
const KNOWN_NAMES = Object.keys(KNOWN_VALUES);

const valueInfo = (report, name) => ({ name, title: name, ...DEFAULT_VALUE, ...KNOWN_VALUES[name], ...report.value_info?.[name] });

// Values that cases of a report have: known to the page first, then in the order of value_info, then the rest.
function reportValues(report) {
  const used = new Set(report.cases.flatMap((k) => Object.keys(k.values || {})));
  const order = [...new Set([...KNOWN_NAMES, ...Object.keys(report.value_info || {}), ...used])];
  return order.filter((name) => used.has(name)).map((name) => valueInfo(report, name));
}

// Numbers of all passes of a value, a pass without it has null.
const passesOf = (k, info) => (k?.values && Object.hasOwn(k.values, info.name) ? [k.values[info.name]].flat() : []);

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// One number for a value of a case, null when the case does not have it.
function numberOf(k, info) {
  const numbers = passesOf(k, info).filter((v) => v != null);
  if (!numbers.length) return null;

  switch (info.summary) {
    case 'median': return median(numbers);
    case 'min': return Math.min(...numbers);
    case 'max': return Math.max(...numbers);
    case 'last': return numbers[numbers.length - 1];
    default: return numbers.reduce((sum, v) => sum + v, 0) / numbers.length;
  }
}

// Difference between the largest and the smallest pass, in % of the shown number.
function spreadPct(k, info) {
  let numbers = passesOf(k, info).filter((v) => v != null);
  const shown = numberOf(k, info);
  if (numbers.length < 2 || !shown) return 0;

  // One slow pass does not change a median, for example the first load after the PC started, so it does not count here either.
  if (info.summary === 'median' && numbers.length > 2) {
    const farthest = numbers.reduce((far, v) => (Math.abs(v - shown) > Math.abs(far - shown) ? v : far));
    numbers = numbers.toSpliced(numbers.indexOf(farthest), 1);
  }

  return ((Math.max(...numbers) - Math.min(...numbers)) / Math.abs(shown)) * 100;
}

// Short number: whole numbers stay as they are, others get fewer digits when they are larger.
function fmtNumber(v) {
  const size = Math.abs(v);
  if (Number.isInteger(v)) return v.toLocaleString('en-US');
  if (size >= 100) return Math.round(v).toLocaleString('en-US');
  if (size >= 10) return v.toFixed(1);
  return size >= 1 ? v.toFixed(2) : String(Number(v.toPrecision(3)));
}

function fmtValue(v, info) {
  const number = info.digits != null ? v.toFixed(info.digits) : fmtNumber(v);
  switch (info.unit) {
    // A value with its own number of digits is always in milliseconds, a frame time of a slow scene can be over a second.
    case 'ms': return Math.abs(v) >= 1000 && info.digits == null ? fmtMs(v) : `${number} ms`;
    case 'mb': return Math.abs(v) >= 10 ? fmtMemory(v) : `${number} MB`;
    case 'fps': return `${v.toFixed(1)} fps`;
    case 'percent': return `${number}%`;
    case 'count': return number;
    default: return info.unit ? `${number} ${info.unit}` : number;
  }
}
// Columns of FPS have it in their title.
const fmtCell = (v, info) => (info.unit === 'fps' ? v.toFixed(1) : fmtValue(v, info));

/* ============================================================================
   Data
============================================================================ */
async function fetchJson(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path} could not be loaded (HTTP ${response.status}).`);
  return response.json();
}

// Commits of the branch, null when GitHub does not give them: the application has no repo, the repo is private,
// or the hourly limit for anonymous requests was reached. The page then shows only commits that have results.
async function loadBranchCommits(application) {
  if (!application.repository) return null;

  try {
    const response = await fetch(`https://api.github.com/repos/${application.repository}/commits?sha=${encodeURIComponent(application.branch)}&per_page=${CONFIG.maxCommits}`);
    if (!response.ok) return null;

    return (await response.json()).map((c) => ({
      sha: c.sha,
      message: c.commit.message.split('\n')[0],
      author: c.author?.login || c.commit.author.name,
      date: c.commit.author.date,
    }));
  } catch (err) {
    return null;
  }
}

async function loadData(folder) {
  const index = await fetchJson(`results/${encodeURIComponent(folder)}/index.json`);
  const application = { branch: 'master', ...index.application };
  const branchCommits = await loadBranchCommits(application);

  // A report that was not published by the publish script has no message and date of its commit.
  const resultCommits = {};
  for (const r of index.reports) resultCommits[r.commit] ||= { message: '', author: '', date: r.started, ...index.commits[r.commit] };

  return {
    application,
    generated_at: index.generated_at,
    hasBranch: branchCommits !== null,
    machines: index.machines.map((m, i) => ({ ...m, id: m.name, index: i })),
    commits: mergeCommits(branchCommits || [], resultCommits),
    reports: index.reports,
  };
}

// Keeps GitHub's order of branch commits and slots in, by date, commits that have results but are not in that list.
function mergeCommits(branchCommits, resultCommits) {
  const listed = new Set(branchCommits.map((c) => c.sha));
  const extra = Object.entries(resultCommits)
    .filter(([sha]) => !listed.has(sha))
    .map(([sha, c]) => ({ sha, ...c }))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  const merged = [];
  let k = 0;
  for (const c of branchCommits) {
    while (k < extra.length && new Date(extra[k].date) > new Date(c.date)) merged.push(extra[k++]);
    merged.push(c);
  }
  return merged.concat(extra.slice(k));
}

const caseTitle = (k, image) => (image.name === DEFAULT_IMAGE_NAME ? k.name : `${k.name}: ${image.name}`);

function prepareSuite(report) {
  const cases = report.cases.map((k) => ({ ...k, suite: report.suite, key: `${report.suite}/${k.name}`, folder: report.folder }));
  const steps = report.steps || [];
  const values = reportValues(report);
  return {
    ...report,
    name: report.suite,
    steps,
    cases,
    duration_sec: report.finished ? (new Date(report.finished) - new Date(report.started)) / 1000 : null,
    // A report without cases did not get to them.
    status: cases.length && [...steps, ...cases].every((x) => x.status === 'passed') ? 'passed' : 'failed',
    columns: values.filter((info) => info.place !== 'details'),
    details: values.filter((info) => info.place === 'details'),
    shots: cases.flatMap((k) => (k.images || []).map((image) => ({
      ...image,
      key: `${k.key}/${image.name}`,
      case: k,
      title: caseTitle(k, image),
      file: report.folder + image.file,
      thumb: report.folder + (image.thumb || image.file),
      difference: image.difference && report.folder + image.difference,
      reference: image.reference && CONFIG.referencesBase + image.reference,
    }))),
  };
}

function prepareRun(reports) {
  const suites = reports.map(prepareSuite).sort((a, b) => a.name.localeCompare(b.name));
  const newest = suites.reduce((a, b) => (new Date(b.started) > new Date(a.started) ? b : a));

  // Suites of one job have the same link, their time is counted once. Reports without a link are timed on their own.
  const jobs = new Map();
  const jobOf = (s) => s.published?.run_url ?? `${s.started} ${s.finished}`;
  for (const s of suites) {
    s.sharesJob = suites.some((other) => other !== s && jobOf(other) === jobOf(s));
    if (!s.finished) continue;

    const id = jobOf(s);
    const job = jobs.get(id) ?? { started: Infinity, finished: -Infinity };
    jobs.set(id, { started: Math.min(job.started, new Date(s.started)), finished: Math.max(job.finished, new Date(s.finished)) });
  }

  // Suites of one job can share a step, for example a build.
  const steps = new Map(suites.flatMap((s) => s.steps.map((step) => [JSON.stringify([step.name, step.status, step.ms]), step])));

  return {
    suites,
    steps: [...steps.values()],
    status: suites.every((s) => s.status === 'passed') ? 'passed' : 'failed',
    started: suites.reduce((first, s) => (new Date(s.started) < new Date(first) ? s.started : first), suites[0].started),
    duration_sec: jobs.size ? [...jobs.values()].reduce((sum, job) => sum + (job.finished - job.started) / 1000, 0) : null,
    run_url: newest.published?.run_url,
    machine: newest.machine,
    cases: new Map(suites.flatMap((s) => s.cases.map((k) => [k.key, k]))),
    shots: suites.flatMap((s) => s.shots),
  };
}

function prepare(raw) {
  const commits = raw.commits.map((c) => {
    const byMachine = Map.groupBy(raw.reports.filter((r) => r.commit === c.sha), (r) => r.machine.name);
    return { ...c, runs: Object.fromEntries([...byMachine].map(([machine, reports]) => [machine, prepareRun(reports)])) };
  });

  // Commits go from newest to oldest. Each suite gets the previous commit it was run for on the same machine,
  // and each case its newest older result that passed, which its changes are compared with.
  for (const m of raw.machines) {
    const previousSha = new Map();
    const lastPassed = new Map();
    for (const c of commits.toReversed()) {
      for (const s of c.runs[m.id]?.suites || []) {
        s.previousSha = previousSha.get(s.name);
        previousSha.set(s.name, c.sha);
        for (const k of s.cases) {
          k.previous = lastPassed.get(k.key);
          if (k.status === 'passed') lastPassed.set(k.key, { case: k, sha: c.sha });
        }
      }
    }
  }

  // What the chart can show: every case with values that are columns in its table, described as in its newest report.
  const charted = new Map();
  for (const s of commits.flatMap((c) => Object.values(c.runs).flatMap((r) => r.suites))) {
    for (const k of s.cases) {
      const entry = charted.get(k.key) ?? { key: k.key, suite: s.name, name: k.name, values: new Map() };
      charted.set(k.key, entry);
      for (const info of s.columns) if (!entry.values.has(info.name) && passesOf(k, info).length) entry.values.set(info.name, info);
    }
  }
  const chartCases = [...charted.values()]
    .map((entry) => ({ ...entry, values: sortValues([...entry.values.values()]) }))
    .sort((a, b) => a.suite.localeCompare(b.suite) || a.name.localeCompare(b.name));
  return { ...raw, commits, chartCases };
}

const knownIndex = (info) => (KNOWN_NAMES.includes(info.name) ? KNOWN_NAMES.indexOf(info.name) : KNOWN_NAMES.length);
const sortValues = (values) => values.sort((a, b) => knownIndex(a) - knownIndex(b));

// Of shown machines only, so a commit that failed only on a hidden machine is not counted as failed.
function commitState(c) {
  const runs = visibleRuns(c);
  if (!runs.length) return 'none';
  return runs.some((r) => r.status === 'failed') ? 'failed' : 'passed';
}

/* ============================================================================
   State
============================================================================ */
// Machines hidden from the chart and the commits table with the machine buttons of the legend, by id.
// Saved in the browser, so they stay hidden on the next visit. All applications share the list.
const HIDDEN_MACHINES_KEY = 'ci-hidden-machines';

function loadHiddenMachines() {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_MACHINES_KEY)) || []);
  } catch (err) {
    return new Set();
  }
}

// Time of the suite of the selected case, the only thing the chart can show that is not a value of a case.
const RUN_TIME = 'run time';

const state = {
  filter: 'all',
  query: '',
  open: new Set(),
  tab: {},
  compare: {},
  // SHA of the commit that an open commit is compared with, by SHA of the open commit.
  against: {},
  // What Compare machines shows, kept for all commits: 'images' or 'values'.
  compareMode: 'images',
  // What the chart shows: key of a case, and name of its value or RUN_TIME.
  chartCase: null,
  chartValue: null,
  // Cases that were opened or closed by hand, by commit SHA, machine and key of the case.
  caseOpen: {},
  hidden: loadHiddenMachines(),
};

// An application whose machines were all hidden from another one shows them all.
function visibleMachines() {
  const shown = DATA.machines.filter((m) => !state.hidden.has(m.id));
  return shown.length ? shown : DATA.machines;
}
const visibleRuns = (c) => visibleMachines().map((m) => c.runs[m.id]).filter(Boolean);

function toggleMachine(id) {
  // When every machine of this application is shown, those that another one hid are cleared first, so only this one gets hidden.
  if (visibleMachines().length === DATA.machines.length) for (const m of DATA.machines) state.hidden.delete(m.id);
  if (state.hidden.has(id)) state.hidden.delete(id);
  else state.hidden.add(id);
  try { localStorage.setItem(HIDDEN_MACHINES_KEY, JSON.stringify([...state.hidden])); } catch (err) { /* storage can be blocked; machines stay hidden until the page is closed */ }
}

/* ============================================================================
   Header and footer
============================================================================ */
const machineSpec = (m, names) => names.map((name) => ({ ram_gb: `${m.ram_gb} GB RAM`, driver: `driver ${m.driver}` }[name] ?? m[name]))
  .filter((text, i) => m[names[i]] != null).join(', ');

function describe(c) {
  const machines = visibleMachines();
  const withStatus = (status) => machines.filter((m) => c.runs[m.id]?.status === status).map((m) => m.id);
  const passed = withStatus('passed'), failed = withStatus('failed');
  if (passed.length === machines.length) return machines.length === 1 ? `passed on ${passed[0]}` : `passed on all ${machines.length} machines`;
  return [failed.length ? `failed on ${joinList(failed)}` : '', passed.length ? `passed on ${joinList(passed)}` : ''].filter(Boolean).join(', ');
}
const shaLink = (sha) => `<button class="sha-link sha" type="button" data-open="${sha}">${short(sha)}</button>`;

// Drawn before results are loaded, so another application can be opened when results of this one can not be loaded.
function renderApplicationSwitch(applications, selected) {
  $('#app-switch').innerHTML = applications
    .map((a, i) => `<a href="${i ? `?app=${encodeURIComponent(a.folder)}` : './'}"${a === selected ? ' aria-current="page"' : ''}>${esc(a.name)}</a>`)
    .join('');
}

function renderHeader() {
  const { name, repository, branch } = DATA.application;
  const [owner, repo] = (repository || '').split('/');
  $('#repo-name').innerHTML = repository ? `<span class="owner">${esc(owner)}/</span>${esc(repo)}` : esc(name);
  document.title = `${name} test results`;
  $('#branch-name').textContent = branch;
  $('#branch-name').hidden = !DATA.hasBranch;
  const latest = DATA.commits[0];
  const finished = DATA.commits.find((c) => visibleRuns(c).length);
  let s = '';
  if (latest === finished && latest) s = `Latest commit ${shaLink(latest.sha)} ${esc(describe(latest))}.`;
  else if (latest) s = `Latest commit ${shaLink(latest.sha)} has no runs.${finished ? ` The last commit with a run, ${shaLink(finished.sha)}, ${esc(describe(finished))}.` : ''}`;
  $('#summary').innerHTML = s || 'No commits found.';

  const weekAgo = new Date() - 7 * 86400000;
  const recent = DATA.commits.flatMap(visibleRuns).filter((r) => new Date(r.started) >= weekAgo);
  const failed = recent.filter((r) => r.status === 'failed').length;
  $('#summary-sub').textContent =
    `Last 7 days: ${recent.length} ${recent.length === 1 ? 'run' : 'runs'}, ${failed} failed. Updated ${fmtDate(DATA.generated_at)}.`
    + (DATA.hasBranch ? '' : ` ${repository ? 'GitHub did not give the commit list, only' : 'Only'} commits with results are shown.`);

  $('#foot').innerHTML = `${DATA.hasBranch ? 'Commits from GitHub, results' : 'Results'} from <code>results/${esc(DATA.folder)}/index.json</code>.`;
}

/* ============================================================================
   Chart
============================================================================ */
const chartCase = () => DATA.chartCases.find((k) => k.key === state.chartCase);

// Every commit can have other suites, so only the suite of the selected case is timed. Without cases there is no suite to select, the whole run is timed.
function timedPart(run) {
  const entry = chartCase();
  return entry ? run.suites.find((s) => s.name === entry.suite) : run;
}

// What the chart shows: number of a run, and how to write it. Long times are in seconds, so labels of the axis stay short.
function chartMeasure() {
  if (state.chartValue === RUN_TIME) {
    const ofSuite = chartCase() ? ` of ${chartCase().suite}` : '';
    const sharesJob = DATA.commits.flatMap((c) => Object.values(c.runs)).some((run) => timedPart(run)?.sharesJob);
    return {
      title: 'Run time',
      heading: `Run time${ofSuite}`,
      note: `Time of the whole run${ofSuite}, in minutes. Lower is better.${sharesJob ? ' When a job ran several suites, it is the time of all of them.' : ''}`,
      get: (run) => { const sec = timedPart(run)?.duration_sec; return sec != null ? sec / 60 : null; },
      fmt: (v) => `${v.toFixed(1)} min`,
    };
  }

  const entry = chartCase();
  const info = entry.values.find((x) => x.name === state.chartValue);
  const numbers = DATA.commits.flatMap((c) => Object.values(c.runs)).map((run) => numberOf(run.cases.get(entry.key), info) ?? 0);
  const inSeconds = info.unit === 'ms' && info.digits == null && Math.max(...numbers) >= 1000;
  const unit = { ms: inSeconds ? 'seconds' : 'milliseconds', mb: 'megabytes', percent: '%', fps: '', count: '' }[info.unit] ?? info.unit;
  return {
    title: info.title,
    heading: `${info.title} of ${entry.name}`,
    note: `${[info.about || info.title, unit].filter(Boolean).join(', in ')}. ${BETTER_TITLE[info.better] ? `${BETTER_TITLE[info.better]}.` : ''}`,
    get: (run) => { const v = numberOf(run.cases.get(entry.key), info); return v != null && inSeconds ? v / 1000 : v; },
    fmt: (v) => (inSeconds ? `${v.toFixed(2)} s` : fmtValue(v, info)),
  };
}

// First case with the most common value is shown when the page opens.
function selectDefaultChart() {
  for (const name of KNOWN_NAMES) {
    const entry = DATA.chartCases.find((k) => k.values.some((info) => info.name === name));
    if (entry) { state.chartCase = entry.key; state.chartValue = name; return; }
  }

  state.chartCase = (DATA.chartCases.find((k) => k.values.length) || DATA.chartCases[0])?.key ?? null;
}

function renderChartControls() {
  // Cases have different values, only those of the selected one are offered.
  const offered = (chartCase()?.values || []).map((info) => [info.name, info.title]);
  if (DATA.commits.some((c) => Object.values(c.runs).some((r) => timedPart(r)?.duration_sec != null)) || !offered.length) offered.push([RUN_TIME, 'Run time']);
  if (!offered.some(([name]) => name === state.chartValue)) state.chartValue = offered[0][0];

  $('#value-switch').innerHTML = offered
    .map(([name, title]) => `<button type="button" data-value="${esc(name)}" aria-pressed="${name === state.chartValue}">${esc(title)}</button>`)
    .join('');
  $('#case-select').innerHTML = [...new Set(DATA.chartCases.map((k) => k.suite))].map((suite) => `<optgroup label="${esc(suite)}">${DATA.chartCases
    .filter((k) => k.suite === suite)
    .map((k) => `<option value="${esc(k.key)}"${k.key === state.chartCase ? ' selected' : ''}>${esc(k.name)}</option>`).join('')}</optgroup>`).join('');
  $('#case-pick').hidden = !DATA.chartCases.length;
  $('#trend-note').textContent = chartMeasure().note;
}

function niceTicks(lo, hi, n) {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}

// Machines are buttons that hide or show them. The last shown machine can not be hidden.
function renderLegend() {
  const shown = visibleMachines();
  $('#legend').innerHTML = DATA.machines
    .map((m) => {
      const isShown = shown.includes(m);
      const isLast = isShown && shown.length === 1;
      const title = isLast ? 'At least one machine stays shown' : `${isShown ? 'Hide' : 'Show'} ${m.id} in the chart and the commits table`;
      return `<li><button class="legend-machine" type="button" data-machine="${esc(m.id)}" aria-pressed="${isShown}" title="${esc(title)}"${isLast ? ' disabled' : ''}>
        ${machineMark(m.index, 11)}<span class="legend-id">${esc(m.id)}</span>${m.gpu ? `<span class="gpu">${esc(m.gpu)}</span>` : ''}</button></li>`;
    })
    .join('')
    + '<li class="legend-gap"><svg width="22" height="10" aria-hidden="true"><line x1="1" y1="5" x2="21" y2="5"/></svg>Dotted: commits in between were not run</li>';
}

let chartCtx = null;
function renderChart() {
  const box = $('#chart');
  const measure = chartMeasure();
  const machines = visibleMachines();
  const val = (c, m) => (c.runs[m.id] ? measure.get(c.runs[m.id]) : null);
  const list = DATA.commits.slice().reverse().filter((c) => machines.some((m) => val(c, m) != null));
  renderChartTable(list, val, measure, machines);
  if (!list.length) {
    box.innerHTML = `<p class="chart-empty">No shown run has ${esc(measure.heading)}.</p>`;
    return;
  }
  const W = Math.max(280, box.clientWidth);
  const narrow = W < 640;
  const H = narrow ? 200 : 240;
  const M = { l: 44, r: narrow ? 12 : 104, t: 14, b: 30 };
  const pw = W - M.l - M.r, ph = H - M.t - M.b;

  const vals = [];
  list.forEach((c) => machines.forEach((m) => { const v = val(c, m); if (v != null) vals.push(v); }));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
  const ticks = niceTicks(Math.max(0, lo - pad), hi + pad, 4);
  lo = ticks[0]; hi = ticks[ticks.length - 1];
  const dx = list.length > 1 ? pw / (list.length - 1) : 0;
  const x = (i) => (list.length === 1 ? M.l + pw / 2 : M.l + i * dx);
  const y = (v) => M.t + ph - ((v - lo) / (hi - lo)) * ph;

  let svg = '';
  for (const t of ticks) {
    svg += `<line class="grid" x1="${M.l}" x2="${M.l + pw}" y1="${y(t)}" y2="${y(t)}"/>`;
    svg += `<text class="tick" x="${M.l - 8}" y="${y(t)}" dy="0.32em" text-anchor="end">${t}</text>`;
  }
  svg += `<line class="axis" x1="${M.l}" x2="${M.l + pw}" y1="${M.t + ph}" y2="${M.t + ph}"/>`;
  const step = dx ? Math.max(1, Math.ceil(60 / dx)) : 1;
  list.forEach((c, i) => {
    if ((list.length - 1 - i) % step === 0) svg += `<text class="xtick" x="${x(i)}" y="${H - 8}" text-anchor="middle">${short(c.sha)}</text>`;
  });

  const ends = [];
  for (const m of machines) {
    const color = seriesColor(m.index);
    const pts = list.map((c, i) => ({ i, v: val(c, m) })).filter((p) => p.v != null);
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      svg += `<line class="series-line${b.i - a.i > 1 ? ' gap' : ''}" style="stroke:${color}" x1="${x(a.i)}" y1="${y(a.v)}" x2="${x(b.i)}" y2="${y(b.v)}"/>`;
    }
    svg += `<g class="mk-svg" style="fill:${color}">${pts.map((p) => shapePath(m.index, x(p.i), y(p.v), 9)).join('')}</g>`;
    if (pts.length) ends.push({ m, y: y(pts[pts.length - 1].v) });
  }
  if (!narrow) {
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 16);
    for (const e of ends) {
      svg += `<g style="fill:${seriesColor(e.m.index)}">${shapePath(e.m.index, M.l + pw + 16, e.y, 8)}</g>`;
      svg += `<text class="end-label" x="${M.l + pw + 26}" y="${e.y}" dy="0.33em">${esc(e.m.id)}</text>`;
    }
  }
  svg += `<line class="crosshair" id="xh" x1="0" x2="0" y1="${M.t}" y2="${M.t + ph}" visibility="hidden"/>`;
  svg += `<g id="hover-dots"></g>`;
  svg += `<rect class="hit" x="${M.l - 12}" y="0" width="${pw + 24}" height="${H}"/>`;

  box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img"
      aria-label="${esc(measure.heading)} per commit for each machine. Use left and right arrow keys to read values, Enter to open the commit.">${svg}</svg>
    <div class="chart-tip" id="chart-tip" hidden></div>`;
  chartCtx = { list, machines, x, y, val, measure, M, pw, dx, W, hovered: null };
  bindChart();
}

function bindChart() {
  const svg = $('#chart svg');
  const tip = $('#chart-tip');
  const ctx = chartCtx;
  const show = (i) => {
    ctx.hovered = i;
    const c = ctx.list[i];
    const xh = $('#xh');
    xh.setAttribute('x1', ctx.x(i)); xh.setAttribute('x2', ctx.x(i)); xh.setAttribute('visibility', 'visible');
    let dots = '', rows = '';
    for (const m of ctx.machines) {
      const v = ctx.val(c, m);
      const r = c.runs[m.id];
      if (v != null) dots += `<g class="mk-svg" style="fill:${seriesColor(m.index)}">${shapePath(m.index, ctx.x(i), ctx.y(v), 12)}</g>`;
      const valText = v != null ? esc(ctx.measure.fmt(v)) : r ? 'No value' : 'Not run';
      rows += `<div class="tip-row">${machineMark(m.index)}<span>${esc(m.id)}</span>${r?.status === 'failed' ? '<span class="tip-fail">failed</span>' : ''}<b>${valText}</b></div>`;
    }
    $('#hover-dots').innerHTML = dots;
    tip.innerHTML = `<div><span class="sha">${short(c.sha)}</span> <span class="tip-date">${esc(fmtDate(c.date))}</span></div>
      <div class="tip-msg">${esc(c.message)}</div>${rows}<div class="tip-hint">Click to open this commit</div>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    let left = ctx.x(i) + 14;
    if (left + tw > ctx.W) left = ctx.x(i) - tw - 14;
    tip.style.left = `${Math.max(0, left)}px`;
  };
  const hide = () => {
    ctx.hovered = null;
    tip.hidden = true;
    $('#xh').setAttribute('visibility', 'hidden');
    $('#hover-dots').innerHTML = '';
  };
  const indexAt = (clientX) => {
    const r = svg.getBoundingClientRect();
    if (!ctx.dx) return 0;
    return clamp(Math.round((clientX - r.left - ctx.M.l) / ctx.dx), 0, ctx.list.length - 1);
  };
  svg.addEventListener('pointermove', (e) => show(indexAt(e.clientX)));
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('click', (e) => openCommit(ctx.list[indexAt(e.clientX)].sha));
  svg.addEventListener('focus', () => show(ctx.list.length - 1));
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (e) => {
    const i = ctx.hovered ?? ctx.list.length - 1;
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(clamp(i - 1, 0, ctx.list.length - 1)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); show(clamp(i + 1, 0, ctx.list.length - 1)); }
    if (e.key === 'Enter') { e.preventDefault(); openCommit(ctx.list[i].sha); }
  });
}

function renderChartTable(list, val, measure, machines) {
  const head = `<tr><th>Commit</th>${machines.map((m) => `<th>${esc(m.id)}</th>`).join('')}</tr>`;
  const body = list.slice().reverse()
    .map((c) => `<tr><td><span class="sha">${short(c.sha)}</span> ${esc(c.message)}</td>${machines
      .map((m) => { const v = val(c, m); return `<td>${v != null ? esc(measure.fmt(v)) : '–'}</td>`; }).join('')}</tr>`)
    .join('');
  $('#chart-table').innerHTML = `<table><caption class="sr-only">${esc(measure.heading)} per commit</caption><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

/* ============================================================================
   Commit matrix
============================================================================ */
// Column widths in pixels, style.css has the same numbers in max-width of .page.
const MATRIX = { commitMin: 280, machine: 140, film: 392, filmMin: 212 };

// Commit column takes what is left, but never less than commitMin: images column gets narrower first, then the matrix scrolls sideways.
function fitMatrix() {
  const wrap = $('.matrix-wrap');
  const fixed = MATRIX.commitMin + visibleMachines().length * MATRIX.machine;
  const film = clamp(wrap.clientWidth - fixed, MATRIX.filmMin, MATRIX.film);
  $('#matrix-cols').lastElementChild.style.width = `${film}px`;
  wrap.style.setProperty('--matrix-min', `${fixed + film}px`);
  // Only when it is needed, because a scrolling box stops the header from sticking to the top of the page.
  wrap.classList.toggle('is-scroll', wrap.clientWidth < fixed + film);
}

function renderMatrixHead() {
  const machines = visibleMachines();
  const n = machines.length;
  // Page gets wider with it, see .page in style.css.
  document.documentElement.style.setProperty('--m', n);
  $('#matrix-cols').innerHTML = `<col>${`<col style="width:${MATRIX.machine}px">`.repeat(n)}<col>`;
  fitMatrix();
  $('#matrix-head').innerHTML = `<tr>
    <th scope="col"><span class="th-title">Commit</span></th>
    ${machines.map((m) => `<th scope="col" title="${esc(machineSpec(m, ['os', 'cpu', 'gpu', 'ram_gb']))}">
      <span class="th-machine">${machineMark(m.index, 11)}${esc(m.id)}</span>
      <span class="th-spec">${esc(m.gpu)}</span></th>`).join('')}
    <th scope="col"><span class="th-title">Images</span></th></tr>`;
}

function filtered() {
  const q = state.query.trim().toLowerCase();
  return DATA.commits.filter((c) => {
    if (state.filter === 'runs' && !visibleRuns(c).length) return false;
    if (state.filter === 'failed' && commitState(c) !== 'failed') return false;
    if (!q) return true;
    return c.message.toLowerCase().includes(q) || c.sha.startsWith(q) || c.author.toLowerCase().includes(q);
  });
}

function renderFilters() {
  const counts = {
    all: DATA.commits.length,
    runs: DATA.commits.filter((c) => visibleRuns(c).length).length,
    failed: DATA.commits.filter((c) => commitState(c) === 'failed').length,
  };
  const label = { all: 'All commits', runs: 'With runs', failed: 'Failed' };
  $('#filters').innerHTML = Object.keys(label)
    .map((k) => `<button type="button" data-filter="${k}" aria-pressed="${state.filter === k}">${label[k]}<span class="count">${counts[k]}</span></button>`)
    .join('');
}

function statusCell(c, m) {
  const r = c.runs[m.id];
  const st = r ? r.status : 'none';
  return `<td class="c-status s-${st}">
    <span class="cell-machine">${machineMark(m.index)}${esc(m.id)}</span>
    <span class="status">${statusIcon(st)}<span class="status-label">${STATUS_LABEL[st]}</span></span>
    ${r?.duration_sec != null ? `<span class="status-sub">${fmtDur(r.duration_sec)}</span>` : ''}</td>`;
}

function filmstrip(c) {
  const withShots = visibleMachines().filter((m) => c.runs[m.id]?.shots.length);
  const m = withShots.find((x) => c.runs[x.id].shots.some((s) => s.status === 'failed')) || withShots[0];
  if (!m) return '<span class="film-empty">–</span>';

  return `<div class="film">${c.runs[m.id].shots.map((s, i) => `<button class="thumb${s.status === 'failed' ? ' is-failed' : ''}" type="button"
      data-shots="${c.sha}|${esc(m.id)}" data-i="${i}" aria-label="Open image ${esc(s.title)} from ${esc(m.id)}${s.status === 'failed' ? ', failed' : ''}"
      title="${esc(s.title)}${s.status === 'failed' ? ' (failed)' : ''}"><img src="${esc(s.thumb)}" alt="" loading="lazy" width="56" height="32"></button>`).join('')}</div>
    <div class="film-src">${machineMark(m.index)}From ${esc(m.id)}</div>`;
}

const chevron = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>';

function rowHTML(c) {
  const machines = visibleMachines();
  const open = state.open.has(c.sha);
  const id = `detail-${short(c.sha)}`;
  let html = `<tr class="commit-row${open ? ' is-open' : ''}" data-sha="${c.sha}">
    <td class="c-commit">
      <button class="row-toggle" type="button" aria-expanded="${open}" aria-controls="${id}" data-toggle="${c.sha}">
        ${chevron}<span class="msg" title="${esc(c.message)}"><span class="sha">${short(c.sha)}</span>${esc(c.message)}</span>
      </button>
      <div class="meta">${c.author ? `${esc(c.author)}, ` : ''}<time datetime="${c.date}" title="${esc(fmtDate(c.date))}">${ago(c.date)}</time></div>
    </td>
    ${machines.map((m) => statusCell(c, m)).join('')}
    <td class="c-film">${filmstrip(c)}</td>
  </tr>`;
  if (open) html += `<tr class="detail-row" id="${id}"><td colspan="${machines.length + 2}">${detailHTML(c)}</td></tr>`;
  return html;
}

function renderRows(focusSel) {
  const rows = filtered();
  const tbody = $('#rows');
  if (!rows.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="${visibleMachines().length + 2}">
      ${state.query ? `No commits match “${esc(state.query)}”.` : 'No commits match this filter.'}
      <button class="theme-btn" type="button" data-clear>Show all commits</button></td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(rowHTML).join('');
  if (focusSel) $(focusSel)?.focus({ preventScroll: true });
}

/* ============================================================================
   Detail panel
============================================================================ */
function defaultTab(c) {
  const ms = visibleMachines();
  return (ms.find((m) => c.runs[m.id]?.status === 'failed') || ms.find((m) => c.runs[m.id]) || ms[0]).id;
}

// A tab selected before its machine was hidden falls back to the default one.
const activeTab = (c) => (visibleMachines().some((m) => m.id === state.tab[c.sha]) ? state.tab[c.sha] : defaultTab(c));

function detailHTML(c) {
  // Row of the commit shows only three lines of its message.
  const message = `<p class="detail-msg">${esc(c.message)}</p>`;
  if (!visibleRuns(c).length) {
    const ranOn = Object.keys(c.runs);
    const notice = ranOn.length
      ? `This commit was run only on hidden machines, ${esc(joinList(ranOn))}.
        <span class="sub">Click a machine above the chart to show it again.</span>`
      : `No runs for this commit.
        <span class="sub">To get results for it, start the workflow by hand from the Actions tab of the private repo and enter this SHA.</span>`;
    return `<div class="detail detail-empty">${message}<p class="notice">${notice}</p></div>`;
  }
  const machines = visibleMachines();
  const compare = !!state.compare[c.sha];
  const other = DATA.commits.find((x) => x.sha === state.against[c.sha]);
  const active = activeTab(c);
  const tabs = machines.map((m) => {
    const st = c.runs[m.id]?.status || 'none';
    const sel = !compare && m.id === active;
    return `<button class="tab${sel ? ' is-active' : ''}" type="button" role="tab" aria-selected="${sel}" data-tab="${c.sha}|${esc(m.id)}">
      ${machineMark(m.index)}<span>${esc(m.id)}</span>${statusIcon(st)}<span class="sr-only">${STATUS_LABEL[st]}</span></button>`;
  }).join('');
  const btn = `<button class="compare-btn" type="button" aria-pressed="${compare}" data-compare="${c.sha}"
    ${visibleRuns(c).length >= 2 ? '' : 'disabled title="Needs results from at least two machines"'}>Compare machines</button>`;
  const machine = machines.find((m) => m.id === active);
  const body = compare ? compareHTML(c) : other ? againstHTML(c, other, machine) : machineHTML(c, machine);
  return `<div class="detail">${message}<div class="detail-bar"><div class="tabs" role="tablist" aria-label="Machines">${tabs}</div>
    <div class="detail-actions">${againstPickHTML(c, other)}${btn}</div></div>${body}</div>`;
}

// List of commits that a commit can be compared with, every other commit that has results.
function againstPickHTML(c, other) {
  const commits = DATA.commits.filter((x) => x.sha !== c.sha && visibleRuns(x).length);
  const text = (x) => `${short(x.sha)} ${x.message.length > 70 ? `${x.message.slice(0, 69)}…` : x.message}`;
  return `<select class="against-pick${other ? ' is-on' : ''}" data-against="${c.sha}" aria-label="Compare with another commit"
    ${commits.length ? '' : 'disabled title="No other commit has results"'}>
    <option value="">${other ? 'Stop comparing commits' : 'Compare with commit…'}</option>
    ${commits.map((x) => `<option value="${x.sha}"${x.sha === other?.sha ? ' selected' : ''}>${esc(text(x))}</option>`).join('')}</select>`;
}

// Long names wrap after an underscore.
const nameHTML = (name) => esc(name).replace(/_/g, '_<wbr>');
const plural = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

function stepsHTML(steps) {
  return steps.map((step) => `<p class="step-line">${statusIcon(step.status)}<span class="sr-only">${STATUS_LABEL[step.status]}</span><span>${esc(step.name)}</span>
    <span class="step-time">${step.ms != null ? fmtMs(step.ms) : ''}</span></p>
    ${step.message ? `<p class="step-msg${step.status === 'passed' ? ' is-warning' : ''}">${esc(step.message)}</p>` : ''}`).join('');
}

// Change of a value from another result. A change smaller than noise of the value, or than the spread of passes
// of either result, is left gray, light scenes vary much more between passes than the noise of the value.
function changeHTML(k, previous, previousSha, info) {
  const value = numberOf(k, info), previousValue = numberOf(previous, info);
  if (value == null || previousValue == null) return '';
  if (previousValue === 0) return value === 0 ? '' : `<span class="change">was ${esc(fmtValue(0, info))}</span>`;

  const pct = Math.round(((value - previousValue) / Math.abs(previousValue)) * 1000) / 10;
  const size = Math.abs(pct);
  const spread = Math.max(spreadPct(k, info), spreadPct(previous, info));
  const withinSpread = info.better !== 'none' && size >= info.noise_pct && size < spread;
  const isColored = info.better !== 'none' && size >= Math.max(info.noise_pct, spread) && pct !== 0;
  const tone = !isColored ? '' : (info.better === 'higher') === (pct > 0) ? ' better' : ' worse';
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '±';
  const title = `${fmtValue(previousValue, info)} in ${short(previousSha)}`
    + (withinSpread ? `. Not colored: passes of this case spread by ${spread.toFixed(1)}%, more than this change.` : '');
  return `<span class="change${tone}${withinSpread ? ' is-noisy' : ''}" title="${esc(title)}">${sign}${size.toFixed(1)}%</span>`;
}

// Tooltip of a value has numbers of all its passes.
function passesTitle(k, info) {
  const passes = passesOf(k, info);
  if (passes.length < 2) return '';

  const text = `${SUMMARY_TITLE[info.summary]} of ${passes.length} passes: ${passes.map((v) => (v != null ? fmtValue(v, info) : 'no value')).join(', ')}`;
  return ` title="${esc(text)}"`;
}

const columnTitle = (info) => esc([info.about || info.title, BETTER_TITLE[info.better]?.toLowerCase()].filter(Boolean).join(', '));

const relatedHTML = (related) => `${esc(related.name)} at <span class="sha"${related.repository ? ` title="${esc(related.repository)}"` : ''}>${short(related.commit)}</span>`;
const sameRelated = (a, b) => a.name === b.name && a.commit === b.commit;
const isOfSuite = (suite, related) => related.of_suite || related.name === suite.name;

function checksHTML(k) {
  if (!k.checks?.length) return '';

  return `<ul class="checks">${k.checks.map((check) => {
    const failed = check.status !== 'passed';
    const values = [check.expected !== undefined ? `Expected ${check.expected}` : '', check.actual !== undefined ? `got ${check.actual}` : ''].filter(Boolean).join(', ');
    // Value of a passed check is shown when it says more than "true".
    const detail = failed
      ? `<span class="check-detail">${esc([values ? `${values[0].toUpperCase()}${values.slice(1)}.` : '', check.message].filter(Boolean).join(' '))}</span>`
      : check.actual !== undefined && String(check.actual) !== 'true'
        ? `<span class="check-value"${check.expected !== undefined ? ` title="Expected ${esc(check.expected)}"` : ''}>${esc(check.actual)}</span>` : '';
    return `<li class="check${failed ? ' is-failed' : ''}">${statusIcon(check.status)}<span class="sr-only">${STATUS_LABEL[check.status]}</span>
      <span class="check-name">${esc(check.name)}</span>${detail}</li>`;
  }).join('')}</ul>`;
}

// Text of opened files by address, so a file stays open when rows are rendered again.
const fileTexts = new Map();

function filesHTML(k) {
  return (k.files || []).map((file) => {
    const address = k.folder + file.file;
    const link = `<a href="${esc(address)}" target="_blank" rel="noopener"${/\.(txt|log)$/i.test(file.file) ? '' : ' download'}>${/\.(txt|log)$/i.test(file.file) ? 'Open in a new tab' : esc(file.name)}</a>`;
    if (!/\.(txt|log)$/i.test(file.file)) return `<p class="file-link">${link}</p>`;

    return `<details class="file" data-file="${esc(address)}"${fileTexts.has(address) ? ' open' : ''}>
      <summary>${esc(file.name)}</summary>${link}<pre>${esc(fileTexts.get(address) ?? 'Loading…')}</pre></details>`;
  }).join('');
}

async function openFile(details) {
  const address = details.dataset.file;
  if (!details.open) { fileTexts.delete(address); return; }
  if (fileTexts.has(address)) return;

  let text;
  try {
    const response = await fetch(address);
    text = response.ok ? await response.text() : `The file could not be loaded (HTTP ${response.status}).`;
  } catch (err) {
    text = `The file could not be loaded. ${err.message}`;
  }
  fileTexts.set(address, text);
  // Rows could be rendered again while the file was loading.
  for (const el of document.querySelectorAll(`[data-file="${CSS.escape(address)}"] pre`)) el.textContent = text;
}

function detailValuesHTML(suite, k) {
  const rows = suite.details.filter((info) => numberOf(k, info) != null).map((info) => `<li title="${columnTitle(info)}"><span>${esc(info.title)}</span>
    <b${passesTitle(k, info)}>${esc(fmtValue(numberOf(k, info), info))}</b>${changeHTML(k, k.previous?.case, k.previous?.sha, info)}</li>`);
  return rows.length ? `<ul class="detail-values">${rows.join('')}</ul>` : '';
}

// Numbers of every pass, for a case that was run several times.
function passesHTML(suite, k) {
  const values = [...suite.columns, ...suite.details].filter((info) => passesOf(k, info).length > 1);
  if (!values.length) return '';

  const count = passesOf(k, values[0]).length;
  const rows = values.map((info) => `<tr><th scope="row" title="${SUMMARY_TITLE[info.summary]} of the passes is shown as the result">${esc(info.title)}</th>
    ${passesOf(k, info).map((v) => `<td>${v != null ? esc(fmtCell(v, info)) : '–'}</td>`).join('')}</tr>`).join('');
  return `<div class="passes-wrap"><table class="passes">
    <thead><tr><th scope="col">All ${count} passes</th>${Array.from({ length: count }, (_, i) => `<th scope="col">${i + 1}</th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function caseShotsHTML(shots, runKey, run, machine) {
  if (!shots.length) return '';

  const figures = shots.map((s) => shotFigure(s, runKey, run.shots.indexOf(s), machine, `<span>${esc(s.name)}</span>`)).join('');
  return `<div class="case-shots${shots.length === 1 ? ' is-one' : ''}">${figures}</div>`;
}

// Small images in the row of a case. An opened case has them larger under its row, so only their number is left.
function stripHTML(shots, runKey, run, open) {
  if (!shots.length) return '';
  if (open) return `<span class="strip-text">${plural(shots.length, 'image')}</span>`;

  const thumbs = shots.map((s) => {
    const difference = s.diff_pct != null ? `${s.diff_pct.toFixed(2)}% different` : '';
    return `<button class="strip-shot${s.status === 'failed' ? ' is-failed' : ''}" type="button" data-shots="${esc(runKey)}" data-i="${run.shots.indexOf(s)}"
      title="${esc([s.title, difference].filter(Boolean).join(', '))}"><img src="${esc(s.thumb)}" alt="${esc(s.title)}" loading="lazy" width="92" height="52"></button>`;
  }).join('');
  const only = shots.length === 1 ? shots[0] : null;
  const text = only?.diff_pct != null ? `<span class="strip-text${only.status === 'failed' ? ' is-failed' : ''}">${only.diff_pct.toFixed(2)}% different</span>` : '';
  return `<div class="strip">${thumbs}${text}</div>`;
}

// What an opened case shows. Images are at the right side, checks take their place in a case without images.
function openedCaseHTML(suite, k, shots, runKey, run, machine) {
  const numbers = detailValuesHTML(suite, k) + passesHTML(suite, k);
  const checks = checksHTML(k) + filesHTML(k);
  const left = shots.length ? numbers + checks : numbers;
  const right = caseShotsHTML(shots, runKey, run, machine) || checks;
  return `<div class="case-open${left && right ? ' is-split' : ''}">${left ? `<div>${left}</div>` : ''}${right ? `<div>${right}</div>` : ''}</div>`;
}

function caseRowsHTML(suite, k, run, runKey, machine, hasChecks) {
  const openKey = `${runKey}|${k.key}`;
  const shots = suite.shots.filter((s) => s.case === k);
  const hasMore = shots.length || k.checks?.length || k.files?.length || suite.details.some((info) => numberOf(k, info) != null)
    || suite.columns.some((info) => passesOf(k, info).length > 1);
  // A case with a failed check is opened, until it is opened or closed by hand.
  const open = !!hasMore && (state.caseOpen[openKey] ?? !!k.checks?.some((check) => check.status !== 'passed'));
  // Input of the case differs from its previous result, so a change in numbers may come from it, not from the application.
  const previousInput = k.previous?.case.input_id;
  const changed = previousInput && k.input_id && previousInput !== k.input_id
    ? ` <span class="case-changed" title="Files of this case changed since ${short(k.previous.sha)}">changed</span>` : '';
  const name = hasMore
    ? `<button class="case-toggle" type="button" aria-expanded="${open}" data-case="${esc(openKey)}">${chevron}<span>${nameHTML(k.name)}</span></button>` : `<span class="case-plain">${nameHTML(k.name)}</span>`;
  const values = suite.columns.map((info, i) => {
    const v = numberOf(k, info);
    return `<td${i ? '' : ' class="case-main"'}${passesTitle(k, info)}>${v != null ? esc(fmtCell(v, info)) : '–'}${changeHTML(k, k.previous?.case, k.previous?.sha, info)}</td>`;
  }).join('');
  const checks = k.checks || [];
  const passedChecks = checks.filter((check) => check.status === 'passed').length;
  const checksCell = hasChecks
    ? `<td class="case-checks${passedChecks < checks.length ? ' is-failed' : ''}">${checks.length ? `${passedChecks} of ${checks.length}` : '–'}</td>` : '';
  const columnCount = 2 + suite.columns.length + (hasChecks ? 1 : 0);

  // Message of a passed case is a warning, for example that frame time did not settle. Note is not about a problem.
  const messageRow = (text, kind, isContinued) => (text
    ? `<tr class="case-under${isContinued ? ' is-continued' : ''}"><td></td><td colspan="${columnCount}" class="case-message${kind}">${esc(text)}</td></tr>` : '');
  const message = messageRow(k.message, k.status === 'passed' ? ' is-warning' : '', k.note || open) + messageRow(k.note, ' is-note', open);
  const opened = open ? `<tr class="case-under"><td></td><td colspan="${columnCount}" class="case-more">${openedCaseHTML(suite, k, shots, runKey, run, machine)}</td></tr>` : '';
  return `<tr class="case-row${message || opened ? ' is-continued' : ''}${open ? ' is-open' : ''}${hasMore ? ' has-more' : ''}">
    <td class="case-icon">${statusIcon(k.status)}<span class="sr-only">${STATUS_LABEL[k.status]}</span></td>
    <th scope="row">${name}${changed}</th>${values}${checksCell}<td class="case-strip">${stripHTML(shots, runKey, run, open)}</td></tr>${message}${opened}`;
}

function suiteHTML(suite, run, runKey, machine, shared) {
  const passed = suite.cases.filter((k) => k.status === 'passed').length;
  const failed = suite.cases.length - passed;
  const count = suite.cases.length ? `${passed} of ${suite.cases.length} passed${failed ? `, ${failed} failed` : ''}` : 'did not run';
  // Commits that every suite of the run has are written once above the suites, except the one that cases of the suite come from.
  const related = (suite.related_commits || []).filter((x) => !shared.some((y) => sameRelated(x, y)))
    .map((x) => (x.name === suite.name ? `<span class="sha" title="${esc(x.repository)}">${short(x.commit)}</span>` : relatedHTML(x))).join(', ');
  const heading = `<h3 class="suite-title">${esc(suite.name)}${related ? `<span class="suite-related">${related}</span>` : ''}<span class="count">${count}</span></h3>`;
  if (!suite.cases.length) return `<section class="suite">${heading}</section>`;

  const hasChecks = suite.cases.some((k) => k.checks?.length);
  return `<section class="suite">${heading}
    <div class="table-wrap"><table class="cases">
      <colgroup><col class="col-icon"><col class="col-name">${'<col class="col-value">'.repeat(suite.columns.length + (hasChecks ? 1 : 0))}<col></colgroup>
      <thead><tr><th><span class="sr-only">Status</span></th><th scope="col"><span class="sr-only">Case</span></th>
        ${suite.columns.map((info) => `<th scope="col" title="${columnTitle(info)}">${esc(info.title)}</th>`).join('')}${hasChecks ? '<th scope="col">Checks</th>' : ''}<th scope="col" class="case-strip"><span class="sr-only">Images</span></th></tr></thead>
      <tbody>${suite.cases.map((k) => caseRowsHTML(suite, k, run, runKey, machine, hasChecks)).join('')}</tbody>
    </table></div></section>`;
}

// What changes of a run are compared with, and what its numbers are.
function changesNote(run) {
  const withValues = run.suites.filter((s) => s.columns.length || s.details.length);
  if (!withValues.length) return '';

  const previous = [...new Set(withValues.map((s) => s.previousSha))];
  const passCount = Math.max(...withValues.flatMap((s) => s.cases.flatMap((k) => Object.values(k.values || {}).map((v) => (Array.isArray(v) ? v.length : 1)))));
  const compared = previous.length > 1 ? 'Changes are compared with the previous result of each suite on this machine, hover a change to see it.'
    : previous[0] ? `Changes are compared with the previous run on this machine, <span class="sha">${short(previous[0])}</span>.`
      : 'These suites were not run on this machine before, there is nothing to compare with yet.';
  const passes = passCount > 1 ? ` Open a case to see all ${passCount} passes.` : '';
  const gray = passCount > 1 && previous.some(Boolean) ? ' A change smaller than the spread of the passes is <span class="is-noisy">not colored</span>.' : '';
  return `<p class="table-note">${compared}${passes}${gray}</p>`;
}

// label is shown in place of the title of the image when it is given.
function shotFigure(s, shotsKey, i, machine, label) {
  const failed = s.status === 'failed';
  const compared = s.status !== undefined ? ' title="Compared with the reference image"' : '';
  const text = s.new_reference ? 'New reference' : s.diff_pct != null ? `${s.diff_pct.toFixed(2)}% different` : s.message || '';
  return `<figure class="shot${failed ? ' is-failed' : ''}">
    <button type="button" class="shot-btn" data-shots="${esc(shotsKey)}" data-i="${i}" aria-label="Open image ${esc(s.title)} from ${esc(machine.id)}">
      <img src="${esc(s.file)}" alt="${esc(s.title)} on ${esc(machine.id)}" loading="lazy" width="960" height="540"></button>
    <figcaption>${label ?? `<span>${esc(s.title)}</span>`}
      <span class="diff${failed ? ' is-failed' : ''}"${compared}>${failed ? statusIcon('failed') : ''}${esc(text)}</span></figcaption>
  </figure>`;
}

function machineHTML(c, m) {
  const run = c.runs[m.id];
  const spec = machineSpec(run?.machine || m, ['os', 'cpu', 'gpu', 'ram_gb', 'driver']);
  const specHTML = spec ? `<p class="spec">${esc(spec)}</p>` : '';
  if (!run) return `${specHTML}<p class="notice">This commit was not run on ${esc(m.id)}.</p>`;

  const link = run.run_url ? ` <a href="${esc(run.run_url)}" target="_blank" rel="noopener">Open run on GitHub</a>` : '';
  const shared = (run.suites[0].related_commits || []).filter((x) => run.suites.every((s) => !isOfSuite(s, x) && s.related_commits?.some((y) => sameRelated(x, y))));
  const key = `${c.sha}|${m.id}`;
  return `${specHTML}
    <p class="run-line">Started ${fmtDate(run.started)}${run.duration_sec != null ? `, took ${fmtDur(run.duration_sec)}` : ''}.${shared.length ? ` With ${shared.map(relatedHTML).join(', ')}.` : ''}${link}</p>
    ${stepsHTML(run.steps)}
    ${changesNote(run)}
    ${run.suites.map((s) => suiteHTML(s, run, key, m, shared)).join('')}`;
}

/* ============================================================================
   Comparison of machines
============================================================================ */
function compareItems(c) {
  const ms = visibleMachines().filter((m) => c.runs[m.id]?.shots.length);
  const titles = new Map(ms.flatMap((m) => c.runs[m.id].shots.map((s) => [s.key, s.title])));
  const grid = [...titles.keys()].map((key) => ms.map((m) => {
    const s = c.runs[m.id].shots.find((x) => x.key === key);
    return s ? { ...s, machine: m.id, sha: c.sha } : null;
  }));
  return { ms, titles: [...titles.values()], grid, flat: grid.flat().filter(Boolean) };
}

const COMPARE_MODES = [['images', 'Images'], ['values', 'Values']];

function compareHTML(c) {
  const hasImages = visibleRuns(c).some((r) => r.shots.length);
  const mode = hasImages ? state.compareMode : 'values';
  const modes = COMPARE_MODES.map(([id, title]) => `<button type="button" aria-pressed="${mode === id}" data-compare-mode="${c.sha}|${id}">${title}</button>`).join('');
  return (hasImages ? `<div class="segmented compare-modes" role="group" aria-label="What to compare">${modes}</div>` : '')
    + (mode === 'values' ? compareValuesHTML(c) : compareShotsHTML(c));
}

function compareShotsHTML(c) {
  const { ms, titles, grid, flat } = compareItems(c);
  let html = '<div></div>' + ms.map((m) => `<div class="c-head">${machineMark(m.index)}${esc(m.id)} <small>${esc(m.gpu)}</small></div>`).join('');
  titles.forEach((title, r) => {
    html += `<div class="c-scene">${nameHTML(title)}</div>`;
    grid[r].forEach((s, k) => {
      html += s ? shotFigure(s, `${c.sha}|compare`, flat.indexOf(s), ms[k], '') : '<div class="c-missing">Not captured</div>';
    });
  });
  return `<div class="compare-wrap"><div class="compare" style="--cols:${ms.length}">${html}</div></div>`;
}

const failedIcon = (k) => (k?.status === 'failed'
  ? `<span class="cm-failed" title="${esc(k.message || 'Failed')}">${statusIcon('failed')}<span class="sr-only">Failed</span></span>` : '');

// One row for every case in each value, one column for every machine, so a row compares the machines.
function compareValuesHTML(c) {
  const ms = visibleMachines().filter((m) => c.runs[m.id]);
  const runs = ms.map((m) => c.runs[m.id]);

  // Suites that describe a value the same way share its group.
  const groups = new Map();
  const steps = { title: 'Steps', better: 'lower', rows: new Map() };
  for (const run of runs) {
    for (const step of run.steps) {
      if (step.ms != null) steps.rows.set(step.name, { name: step.name, info: { name: 'ms', unit: 'ms', better: 'lower', summary: 'last' }, find: (r) => { const s = r.steps.find((x) => x.name === step.name && x.ms != null); return s && { ...s, values: { ms: s.ms } }; } });
    }
    for (const suite of run.suites) {
      for (const info of suite.columns) {
        const id = JSON.stringify([info.name, info.title, info.unit, info.better]);
        if (!groups.has(id)) groups.set(id, { ...info, rows: new Map() });
        for (const k of suite.cases) if (numberOf(k, info) != null) groups.get(id).rows.set(k.key, { name: k.name, suite: suite.name, info, find: (r) => r.cases.get(k.key) });
      }
    }
  }

  const rowHTMLOf = (row, sameNames) => {
    const cases = runs.map((r) => row.find(r));
    const values = cases.map((k) => numberOf(k, row.info));
    const present = values.filter((v) => v != null);
    const best = present.length > 1 && row.info.better !== 'none' ? (row.info.better === 'higher' ? Math.max(...present) : Math.min(...present)) : null;
    const cells = cases.map((k, i) => {
      const v = values[i];
      if (v == null) return `<td>${failedIcon(k)}–<span class="cm-rel"></span></td>`;

      const isBest = best != null && v === best;
      const pct = best != null && !isBest && best > 0 ? ((v - best) / best) * 100 : null;
      const relative = isBest ? 'best' : pct != null ? `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%` : '';
      return `<td${isBest ? ' class="is-best"' : ''}${passesTitle(k, row.info)}>${failedIcon(k)}${esc(fmtCell(v, row.info))}<span class="cm-rel">${relative}</span></td>`;
    }).join('');
    return `<tr><th scope="row">${sameNames.has(row.name) ? `${nameHTML(row.suite)}: ` : ''}${nameHTML(row.name)}</th>${cells}</tr>`;
  };

  const head = ms.map((m) => `<th scope="col">${machineMark(m.index)}${esc(m.id)}<small>${esc(c.runs[m.id].machine.gpu)}</small></th>`).join('');
  const body = [steps, ...sortValues([...groups.values()])].filter((group) => group.rows.size).map((group) => {
    const rows = [...group.rows.values()].sort((a, b) => (a.suite || '').localeCompare(b.suite || ''));
    const names = rows.map((row) => row.name);
    const sameNames = new Set(names.filter((name, i) => names.indexOf(name) !== i));
    return `<tbody>
    <tr class="cm-group"><th colspan="${ms.length + 1}" scope="rowgroup">${esc(group.title)}<span class="count">${BETTER_TITLE[group.better]?.toLowerCase() ?? ''}</span></th></tr>
    ${rows.map((row) => rowHTMLOf(row, sameNames)).join('')}</tbody>`;
  }).join('');
  if (!body) return '<p class="notice">Results of this commit have no values to compare.</p>';

  const note = ms.length > 1
    ? 'The best value of each row is green, the other machines show how far they are from it.'
    : 'Only one machine has results for this commit.';
  return `<p class="table-note">${note}</p>
    <div class="compare-wrap"><table class="cmp-metrics">
      <thead><tr><th scope="col"><span class="sr-only">Case</span></th>${head}</tr></thead>
      ${body}
    </table></div>`;
}

/* ============================================================================
   Comparison of two commits

   Opened commit c is compared with commit other, on the machine of the selected tab.
   Changes go from other to c, whichever of them is newer.
============================================================================ */
// Images of both commits on a machine. In flat the two images of a pair follow each other,
// so arrow keys of the image viewer switch between the commits.
function againstItems(c, other, m) {
  const shots = (commit) => (commit.runs[m.id]?.shots || []).map((s) => ({ ...s, machine: m.id, sha: commit.sha }));
  const otherShots = shots(other), ownShots = shots(c);
  const titles = new Map([...ownShots, ...otherShots].map((s) => [s.key, s.title]));
  const pairs = [...titles].map(([key, title]) => ({
    title,
    other: otherShots.find((s) => s.key === key),
    own: ownShots.find((s) => s.key === key),
  }));
  return { pairs, flat: pairs.flatMap((p) => [p.other, p.own]).filter(Boolean) };
}

function againstSuiteHTML(own, otherSuite, c, other) {
  // Values and cases of the opened commit first, then those that only the other commit has.
  const columns = sortValues([...own.columns, ...otherSuite.columns.filter((info) => !own.columns.some((x) => x.name === info.name))]);
  const names = [...new Set([...own.cases, ...otherSuite.cases].map((k) => k.name))];
  const items = names.map((name) => ({ name, own: own.cases.find((k) => k.name === name), other: otherSuite.cases.find((k) => k.name === name) }));
  const hasChecks = items.some((it) => it.own?.checks?.length || it.other?.checks?.length);

  const valueCell = (k, info, classes) => {
    const v = numberOf(k, info);
    return `<td class="${classes}"${passesTitle(k, info)}>${failedIcon(k)}${v != null ? esc(fmtCell(v, info)) : '–'}</td>`;
  };
  const checksCell = (k, classes) => {
    const passed = k?.checks?.filter((check) => check.status === 'passed').length;
    return `<td class="${classes}">${failedIcon(k)}${k?.checks?.length ? `${passed} of ${k.checks.length}` : '–'}</td>`;
  };
  const rows = items.map((it) => {
    const changed = it.own?.input_id && it.other?.input_id && it.own.input_id !== it.other.input_id
      ? ' <span class="case-changed" title="Files of this case differ between the two commits">changed</span>' : '';
    const cells = columns.map((info) => `${valueCell(it.other, info, 'cc-first')}${valueCell(it.own, info, 'cc-own')}<td class="cc-change">${changeHTML(it.own, it.other, other.sha, info) || '–'}</td>`).join('');
    const checks = hasChecks ? checksCell(it.other, 'cc-first') + checksCell(it.own, 'cc-own') : '';
    return `<tr><th scope="row" class="cc-name">${nameHTML(it.name)}${changed}</th>${cells}${checks}</tr>`;
  }).join('');

  const shas = `<th scope="col" class="cc-first"><span class="sha">${short(other.sha)}</span></th><th scope="col" class="cc-own"><span class="sha">${short(c.sha)}</span></th>`;
  const groupHead = columns.map((info) => `<th colspan="3" scope="colgroup" class="cc-first">${esc(info.title)}<span class="count">${BETTER_TITLE[info.better]?.toLowerCase() ?? ''}</span></th>`).join('')
    + (hasChecks ? '<th colspan="2" scope="colgroup" class="cc-first">Checks</th>' : '');
  const columnHead = columns.map(() => `${shas}<th scope="col">Change</th>`).join('') + (hasChecks ? shas : '');
  const status = columns.length || hasChecks ? '' : '<p class="notice">This suite has no values and checks to compare.</p>';
  return `<section class="suite"><h3 class="suite-title">${esc(own.name)}<span class="count">${plural(items.length, 'case')}</span></h3>
    ${status || `<div class="table-wrap"><table class="cmp-commits">
      <thead><tr><th rowspan="2" scope="col" class="cc-name"><span class="sr-only">Case</span></th>${groupHead}</tr><tr>${columnHead}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`}</section>`;
}

function againstShotsHTML(c, other, m) {
  const { pairs, flat } = againstItems(c, other, m);
  if (!flat.length) return '';

  const key = `${c.sha}|${m.id}|${other.sha}`;
  const side = (s, sha) => {
    const label = `<span class="sha">${short(sha)}</span>`;
    return s ? shotFigure(s, key, flat.indexOf(s), m, label)
      : `<figure class="shot"><div class="shot-missing">Not captured</div><figcaption>${label}</figcaption></figure>`;
  };
  return `<h3 class="against-shots">Images <span class="count">${pairs.length}</span></h3>
    <p class="table-note">Open an image and use the arrow keys to switch between the two commits.</p>
    <div class="pairs">${pairs.map((p) => `<div class="pair"><h4>${esc(p.title)}</h4>
      <div class="pair-shots">${side(p.other, other.sha)}${side(p.own, c.sha)}</div></div>`).join('')}</div>`;
}

// Other repos that the results depend on, only those that differ between the commits.
function relatedChangesHTML(run, otherRun) {
  const commitsOf = (r) => new Map(r.suites.flatMap((s) => (s.related_commits || []).map((x) => [x.name, x.commit])));
  const own = commitsOf(run), previous = commitsOf(otherRun);
  const changes = [...own].filter(([name, commit]) => previous.has(name) && previous.get(name) !== commit)
    .map(([name, commit]) => `${esc(name)} <span class="sha">${short(previous.get(name))}</span> → <span class="sha">${short(commit)}</span>`);
  return changes.length ? ` Also different: ${changes.join(', ')}.` : '';
}

function againstHTML(c, other, m) {
  const run = c.runs[m.id], otherRun = other.runs[m.id];
  const intro = `<p class="against-line">Compared with ${shaLink(other.sha)} ${esc(other.message)}
    <span class="against-when">${esc([other.author, ago(other.date)].filter(Boolean).join(', '))}.</span>${run && otherRun ? relatedChangesHTML(run, otherRun) : ''}</p>`;
  if (!run || !otherRun) {
    const both = visibleMachines().filter((x) => c.runs[x.id] && other.runs[x.id]).map((x) => x.id);
    return `${intro}<p class="notice"><span class="sha">${short((run ? other : c).sha)}</span> has no results on ${esc(m.id)}.
      <span class="sub">${both.length ? `Both commits have results on ${esc(joinList(both))}.` : 'No machine has results for both commits.'}</span></p>`;
  }

  const inBoth = run.suites.filter((s) => otherRun.suites.some((x) => x.name === s.name));
  const onlyIn = (a, b, sha) => {
    const names = a.suites.filter((s) => !b.suites.some((x) => x.name === s.name)).map((s) => s.name);
    return names.length ? ` Only <span class="sha">${short(sha)}</span> has ${esc(joinList(names))}.` : '';
  };
  const note = `<p class="table-note">Change is from <span class="sha">${short(other.sha)}</span> to <span class="sha">${short(c.sha)}</span> on ${esc(m.id)}, hover a value to see its passes.
    A change smaller than the spread of the passes is <span class="is-noisy">not colored</span>.${onlyIn(run, otherRun, c.sha)}${onlyIn(otherRun, run, other.sha)}</p>`;
  return intro + note + inBoth.map((s) => againstSuiteHTML(s, otherRun.suites.find((x) => x.name === s.name), c, other)).join('') + againstShotsHTML(c, other, m);
}

/* ============================================================================
   Image viewer
============================================================================ */
const lb = { items: [], i: 0 };
function itemsFor(key) {
  const [sha, mid, otherSha] = key.split('|');
  const c = DATA.commits.find((x) => x.sha === sha);
  if (otherSha) return againstItems(c, DATA.commits.find((x) => x.sha === otherSha), DATA.machines.find((m) => m.id === mid)).flat;
  if (mid === 'compare') return compareItems(c).flat;
  return c.runs[mid].shots.map((s) => ({ ...s, machine: mid, sha }));
}
function showLightboxItem() {
  const it = lb.items[lb.i];
  const img = $('#lb-img');
  img.src = it.file;
  img.alt = `${it.title} on ${it.machine}`;
  $('#lb-caption').textContent = `${it.title}, ${it.machine}`;
  $('#lb-count').textContent = `${lb.i + 1} of ${lb.items.length}`;
  const failed = it.status === 'failed';
  $('#lb-detail').innerHTML = `${esc(it.case.suite)}, commit <span class="sha">${short(it.sha)}</span>. `
    + (it.diff_pct != null ? `<span class="${failed ? 'bad' : ''}">${it.diff_pct.toFixed(2)}% of pixels different from the reference image${it.max_diff_pct != null ? `, the limit is ${it.max_diff_pct}%` : ''}${failed ? ', failed' : ''}.</span>` : '')
    + (it.message ? ` <span class="${failed ? 'bad' : ''}">${esc(it.message)}</span>` : '')
    + (it.new_reference ? ' This image became the reference image.' : '')
    + (it.difference ? ` <a href="${esc(it.difference)}" target="_blank" rel="noopener">Show changed pixels</a>.` : '')
    + (it.reference ? ` <a href="${esc(it.reference)}" target="_blank" rel="noopener">Open reference</a>.` : '')
    + (lb.items.length > 1 ? ' Use the arrow keys to move between images.' : '');
  document.querySelectorAll('.lb-nav').forEach((b) => { b.disabled = lb.items.length < 2; });
}
function openLightbox(key, i) {
  lb.items = itemsFor(key);
  lb.i = i;
  showLightboxItem();
  const d = $('#lightbox');
  if (!d.open) d.showModal();
}
function stepLightbox(d) {
  if (lb.items.length < 2) return;
  lb.i = (lb.i + d + lb.items.length) % lb.items.length;
  showLightboxItem();
}

/* ============================================================================
   Actions
============================================================================ */
function openCommit(sha) {
  if (!filtered().some((c) => c.sha === sha)) {
    state.filter = 'all'; state.query = ''; $('#search').value = '';
    renderFilters();
  }
  state.open.add(sha);
  const sel = `[data-toggle="${sha}"]`;
  renderRows(sel);
  $(`tr[data-sha="${sha}"]`)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

function bindEvents() {
  // A toggle event does not bubble, it is caught on its way down.
  $('#rows').addEventListener('toggle', (e) => {
    if (e.target.dataset?.file) openFile(e.target);
  }, true);

  $('#rows').addEventListener('click', (e) => {
    const shot = e.target.closest('[data-shots]');
    if (shot) { openLightbox(shot.dataset.shots, +shot.dataset.i); return; }
    // A click anywhere in the row of a case opens it.
    const toggle = e.target.closest('tr.case-row')?.querySelector('[data-case]');
    if (toggle) {
      state.caseOpen[toggle.dataset.case] = toggle.getAttribute('aria-expanded') !== 'true';
      renderRows(`[data-case="${CSS.escape(toggle.dataset.case)}"]`); return;
    }
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      const [sha, mid] = tab.dataset.tab.split('|');
      state.tab[sha] = mid; state.compare[sha] = false;
      renderRows(`[data-tab="${sha}|${mid}"]`); return;
    }
    const mode = e.target.closest('[data-compare-mode]');
    if (mode) {
      state.compareMode = mode.dataset.compareMode.split('|')[1];
      renderRows(`[data-compare-mode="${mode.dataset.compareMode}"]`); return;
    }
    const cmp = e.target.closest('[data-compare]');
    if (cmp) {
      const sha = cmp.dataset.compare;
      state.compare[sha] = !state.compare[sha];
      // Details of a commit show one comparison at a time.
      if (state.compare[sha]) delete state.against[sha];
      renderRows(`[data-compare="${sha}"]`); return;
    }
    if (e.target.closest('[data-clear]')) {
      state.filter = 'all'; state.query = ''; $('#search').value = '';
      renderFilters(); renderRows(); return;
    }
    if (e.target.closest('a, .detail-row')) return;
    const row = e.target.closest('tr.commit-row');
    if (row) {
      const sha = row.dataset.sha;
      state.open.has(sha) ? state.open.delete(sha) : state.open.add(sha);
      renderRows(`[data-toggle="${sha}"]`);
    }
  });

  $('#rows').addEventListener('change', (e) => {
    const pick = e.target.closest('[data-against]');
    if (!pick) return;

    const sha = pick.dataset.against;
    if (pick.value) {
      state.against[sha] = pick.value;
      state.compare[sha] = false;
      // Selected machine may have no results for one of the commits, then the first machine that has both is selected.
      const c = DATA.commits.find((x) => x.sha === sha);
      const other = DATA.commits.find((x) => x.sha === pick.value);
      const hasBoth = (m) => c.runs[m.id] && other.runs[m.id];
      const active = DATA.machines.find((m) => m.id === activeTab(c));
      if (!hasBoth(active)) state.tab[sha] = (visibleMachines().find(hasBoth) || active).id;
    } else {
      delete state.against[sha];
    }
    renderRows(`[data-against="${sha}"]`);
  });

  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    state.filter = b.dataset.filter;
    renderFilters(); renderRows();
  });
  $('#search').addEventListener('input', (e) => { state.query = e.target.value; renderRows(); });
  $('#value-switch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-value]');
    if (!b) return;
    state.chartValue = b.dataset.value;
    renderChartControls(); renderChart();
  });
  $('#case-select').addEventListener('change', (e) => { state.chartCase = e.target.value; renderChartControls(); renderChart(); });
  $('#legend').addEventListener('click', (e) => {
    const b = e.target.closest('[data-machine]');
    if (!b || b.disabled) return;

    const id = b.dataset.machine;
    toggleMachine(id);
    renderHeader(); renderLegend(); renderMatrixHead(); renderFilters(); renderRows(); renderChart();
    $(`[data-machine="${CSS.escape(id)}"]`)?.focus();
  });
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) openCommit(o.dataset.open);
  });

  const d = $('#lightbox');
  d.addEventListener('click', (e) => {
    if (e.target === d) { d.close(); return; }
    const b = e.target.closest('[data-lb]');
    if (!b) return;
    if (b.dataset.lb === 'close') d.close();
    if (b.dataset.lb === 'prev') stepLightbox(-1);
    if (b.dataset.lb === 'next') stepLightbox(1);
  });
  d.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); }
  });

  // Theme: Auto (follows Windows setting), Light, Dark.
  const themes = ['auto', 'light', 'dark'];
  const themeBtn = $('#theme-btn');
  let theme = document.documentElement.getAttribute('data-theme') || 'auto';
  const paintThemeBtn = () => { themeBtn.textContent = `Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`; };
  paintThemeBtn();
  themeBtn.addEventListener('click', () => {
    theme = themes[(themes.indexOf(theme) + 1) % themes.length];
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('ci-theme', theme); } catch (err) { /* storage can be blocked; theme still applies */ }
    paintThemeBtn();
  });

  let raf = 0, lastW = $('#chart').clientWidth;
  new ResizeObserver(() => {
    const w = $('#chart').clientWidth;
    if (w === lastW) return;
    lastW = w;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(renderChart);
  }).observe($('#chart'));

  new ResizeObserver(fitMatrix).observe($('.matrix-wrap'));
}

/* ============================================================================
   Start
============================================================================ */
(async function start() {
  // Page address ?app=<folder in results/> opens that application, any other address opens the first one.
  const requested = new URLSearchParams(window.location.search).get('app');
  try {
    const { applications } = await fetchJson('results/index.json');
    const application = applications.find((a) => a.folder === requested) || applications[0];
    if (!application) { $('#summary').textContent = 'There are no results yet.'; return; }

    renderApplicationSwitch(applications, application);
    DATA = { ...prepare(await loadData(application.folder)), folder: application.folder };
  } catch (err) {
    $('#summary').textContent = `Results could not be loaded. ${err.message}`;
    return;
  }
  selectDefaultChart();
  const newest = DATA.commits.find((c) => visibleRuns(c).length);
  if (newest) state.open.add(newest.sha);

  renderHeader();
  renderChartControls();
  renderLegend();
  renderMatrixHead();
  renderFilters();
  renderRows();
  renderChart();
  bindEvents();
})();
