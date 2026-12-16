/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Collects the facts a dependency-upgrade review starts from and prints them as JSON: which
 * packages the PR bumps, which team owns each one per renovate.json, who owns the files the PR
 * changes, and where each package is imported.
 *
 * Usage (run from the repo root; needs the `gh` CLI for --pr):
 *   node .agents/skills/review-dependency-upgrade/scripts/upgrade_context.mjs --pr <number|url> [--team <slug>] [--max-files 80]
 *   node .agents/skills/review-dependency-upgrade/scripts/upgrade_context.mjs --package <name> [--team <slug>]
 *
 * With --team, the output also says whether that team owns the upgrade or only some of the files
 * involved (`team.role`), and lists the team's files first.
 *
 * Covers npm packages in the root package.json only. Changes are grouped by package without
 * collapsing individual dependency or resolution entries. Kibana workspace packages are left out.
 *
 * PR manifests and ownership files come from GitHub. Usage and lockfile evidence still describe
 * the local checkout. This script never writes.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { diffManifests, localPinsFor } from './dependency_review.mts';

const args = process.argv.slice(2);
const getFlags = (name) =>
  args.flatMap((arg, index) => (arg === name && args[index + 1] ? [args[index + 1]] : []));
const getFlag = (name) => getFlags(name)[0];

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const run = (command, commandArgs) =>
  execFileSync(command, commandArgs, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60_000,
    env: { ...process.env, GH_PAGER: 'cat' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const tryRun = (command, commandArgs) => {
  try {
    return run(command, commandArgs);
  } catch {
    return undefined;
  }
};

// With --paginate, gh applies the jq filter once per page, so emit one JSON array per line.
const ghPages = (endpoint, jq) =>
  run('gh', ['api', '--paginate', endpoint, '--jq', `[${jq}] | @json`])
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => JSON.parse(line));

const repoRoot = tryRun('git', ['rev-parse', '--show-toplevel'])?.trim();
if (!repoRoot) fail('Run this from inside a Kibana checkout.');
const fromRoot = (...parts) => path.join(repoRoot, ...parts);
const readJson = (file) => JSON.parse(fs.readFileSync(fromRoot(file), 'utf8'));
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const notes = [];
const maxFiles = Number(getFlag('--max-files') ?? 80);
if (!Number.isSafeInteger(maxFiles) || maxFiles < 0)
  fail('--max-files must be a nonnegative integer.');

// ---------------------------------------------------------------------------
// The PR
// ---------------------------------------------------------------------------

const readPr = (prArg) => {
  const number =
    prArg.match(/^https:\/\/github\.com\/elastic\/kibana\/pull\/(\d+)(?:[/?#].*)?$/i)?.[1] ??
    prArg.match(/^#?(\d+)$/)?.[1];
  if (!number) fail(`Expected an elastic/kibana PR number or URL, got "${prArg}".`);
  let pr;
  try {
    pr = JSON.parse(run('gh', ['api', `repos/elastic/kibana/pulls/${number}`]));
  } catch (error) {
    fail(`Could not read PR ${number} with gh: ${error.stderr || error.message}`);
  }
  const files = ghPages(
    `repos/elastic/kibana/pulls/${number}/files?per_page=100`,
    '.[] | {file: .filename, previousFile: .previous_filename}'
  );
  const commits = ghPages(
    `repos/elastic/kibana/pulls/${number}/commits?per_page=100`,
    '.[] | {sha: .sha[0:10], author: (.author.login // .commit.author.name), message: (.commit.message | split("\\n")[0])}'
  );
  return { number: Number(number), pr, files, commits };
};

const readGitHubFile = (file, ref) =>
  run('gh', [
    'api',
    '-X',
    'GET',
    `repos/elastic/kibana/contents/${file}`,
    '-f',
    `ref=${ref}`,
    '-H',
    'Accept: application/vnd.github.raw+json',
  ]);

const readMergeBase = ({ base, head }) =>
  run('gh', [
    'api',
    '-X',
    'GET',
    `repos/elastic/kibana/compare/${base.sha}...${head.sha}`,
    '-F',
    'per_page=1',
    '--jq',
    '.merge_base_commit.sha',
  ]).trim();

const readPrSnapshot = (prData) => {
  const { pr, files } = prData;
  const completeFiles = files.length === pr.changed_files;
  if (!completeFiles)
    notes.push('GitHub did not return every changed file; file ownership is incomplete.');
  const rootManifestChanged = files.some(
    ({ file, previousFile }) => file === 'package.json' || previousFile === 'package.json'
  );
  if (completeFiles && !rootManifestChanged) return { status: 'no-root-manifest-change' };
  try {
    // A three-dot PR diff starts at the merge base, not at the current tip of the base branch.
    const mergeBase = readMergeBase(pr);
    if (!/^[\da-f]{40}$/i.test(mergeBase))
      throw new Error('GitHub did not return a merge-base SHA.');
    const readManifest = (ref) => JSON.parse(readGitHubFile('package.json', ref));
    const changes = diffManifests(readManifest(mergeBase), readManifest(pr.head.sha));
    return {
      status: changes.packages.length ? 'found' : 'no-dependency-change',
      mergeBase,
      ...changes,
    };
  } catch (error) {
    notes.push(
      `Could not compare the PR manifests: ${String(error.stderr || error.message).trim()}`
    );
    return { status: 'unverified' };
  }
};

// ---------------------------------------------------------------------------
// Packages bumped
// ---------------------------------------------------------------------------

const localPackageJson = readJson('package.json');

const installedVersionOf = (name) => {
  try {
    return readJson(path.join('node_modules', name, 'package.json')).version;
  } catch {
    return undefined;
  }
};

const describePackage = ({ name, entries }) => ({
  name,
  entries,
  localPins: localPinsFor(localPackageJson, name),
  installedVersion: installedVersionOf(name),
});

// ---------------------------------------------------------------------------
// Ownership: renovate.json rules and CODEOWNERS
// ---------------------------------------------------------------------------

const normalizeTeam = (name) =>
  name
    .trim()
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/^team:/, '')
    .replace(/^elastic\//, '');

// The part of a CODEOWNERS pattern before its first wildcard, used to skip entries that cannot match.
const staticPrefix = (pattern) => {
  if (!pattern.includes('/')) return '';
  const anchored = pattern.replace(/^\//, '');
  const wildcard = anchored.search(/[*?[]/);
  return wildcard === -1 ? anchored : anchored.slice(0, wildcard);
};

const loadCodeOwners = (contents) => {
  if (contents === undefined) return undefined;
  let ignore;
  try {
    ignore = createRequire(fromRoot('package.json'))('ignore');
  } catch {
    notes.push(
      'CODEOWNERS could not be evaluated because node_modules is missing; file owners are empty. Run `node scripts/kbn bootstrap`, or use `node scripts/get_owners_for_file --path <file>`.'
    );
    return undefined;
  }
  const entries = [];
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [rawPattern, ...owners] = line.split(/\s+/);
    const pattern = rawPattern.replace(/\/$/, '');
    entries.push({
      prefix: staticPrefix(pattern),
      teams: owners
        .map((owner) => owner.replace(/^@/, ''))
        .filter((owner) => owner !== 'kibanamachine'),
      matcher: ignore().add(pattern),
    });
  }
  // Later CODEOWNERS lines override earlier ones.
  return entries.reverse();
};

let codeOwners;
const ownersCache = new Map();
const ownersOf = (file) => {
  if (!codeOwners) return [];
  if (!ownersCache.has(file)) {
    const entry = codeOwners.find(
      ({ prefix, matcher }) => file.startsWith(prefix) && matcher.test(file).ignored
    );
    ownersCache.set(file, entry?.teams ?? []);
  }
  return ownersCache.get(file);
};
const ownerKey = (owners) =>
  owners.length ? owners.join(', ') : codeOwners ? '(no owner)' : '(ownership unavailable)';

// ---------------------------------------------------------------------------
// The team the review is for (optional)
// ---------------------------------------------------------------------------

const teamInput = getFlag('--team');
const team = teamInput ? normalizeTeam(teamInput) : undefined;
const isTeam = (owners) => Boolean(team) && owners.some((owner) => normalizeTeam(owner) === team);

// ---------------------------------------------------------------------------
// Where a package is used
// ---------------------------------------------------------------------------

const TEST_FILE =
  /(\.(test|spec|stories|story|mock|mocks)\.[cm]?[jt]sx?$)|\/(__tests__|__mocks__|__fixtures__|__stories__|__jest__|test|tests|test_helpers|test_utils|test_suites|integration_tests|scout[^/]*|cypress|e2e|ftr_e2e|mocks|fixtures|storybook|\.storybook)\//;
const TOOLING_FILE = /^(scripts|src\/dev|\.buildkite|kbn_pm|\.oxlint|\.github)\//;
const MODULE_TYPE_RUNS_IN = {
  'shared-browser': 'browser',
  'shared-server': 'server',
  'shared-common': 'browser+server',
  tooling: 'tooling',
  'test-helper': 'test',
  'functional-tests': 'test',
};

const moduleTypeCache = new Map();
const moduleTypeOf = (dir) => {
  if (dir === '.' || dir === '') return undefined;
  if (!moduleTypeCache.has(dir)) {
    const manifest = fromRoot(dir, 'kibana.jsonc');
    moduleTypeCache.set(
      dir,
      fs.existsSync(manifest)
        ? fs.readFileSync(manifest, 'utf8').match(/"type":\s*"([^"]+)"/)?.[1]
        : moduleTypeOf(path.dirname(dir))
    );
  }
  return moduleTypeCache.get(dir);
};

// A guess from the path and the module type; confirm it for the files that matter.
const runsIn = (file) => {
  if (TEST_FILE.test(file)) return 'test';
  if (TOOLING_FILE.test(file)) return 'tooling';
  if (file.includes('/public/')) return 'browser';
  if (file.includes('/server/')) return 'server';
  if (file.includes('/common/')) return 'browser+server';
  return MODULE_TYPE_RUNS_IN[moduleTypeOf(path.dirname(file))] ?? 'unknown';
};

const scanUsage = (name, ownsDependency) => {
  const escaped = escapeRegExp(name);
  const specifier = `['"](${escaped}(?:/[^'"]*)?)['"]`;
  const importLine = new RegExp(
    `(?:\\bfrom\\s*|\\brequire(?:\\.resolve)?\\(\\s*|\\bimport\\(\\s*|^\\s*import\\s*)${specifier}`
  );
  const mockLine = new RegExp(
    `jest\\.(?:mock|doMock|unmock|requireActual|requireMock)\\(\\s*${specifier}`
  );
  let output = '';
  let scanComplete = true;
  try {
    output = run('git', [
      '-C',
      repoRoot,
      'grep',
      '-n',
      '-I',
      '-E',
      `['"]${escaped}(/[^'"]*)?['"]`,
      '--',
      ...['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'].map((ext) => `*.${ext}`),
    ]);
  } catch (error) {
    // git grep exits with 1 when it completed and found no matches.
    if (error.status !== 1) {
      scanComplete = false;
      notes.push(`Could not scan local imports for ${name}; the usage count is unavailable.`);
    }
  }

  const byFile = new Map();
  for (const row of output.split('\n')) {
    const match = row.match(/^([^:]+):(\d+):(.*)$/);
    if (!match) continue;
    const [, file, line, text] = match;
    const record = byFile.get(file) ?? { imports: [], mocks: [], mentions: [] };
    byFile.set(file, record);
    const imported = text.match(importLine);
    if (imported) {
      record.imports.push({
        line: Number(line),
        specifier: imported[1],
        typeOnly: /^\s*(import|export)\s+type\b/.test(text),
      });
    } else if (mockLine.test(text)) {
      record.mocks.push(Number(line));
    } else {
      record.mentions.push(Number(line));
    }
  }

  const importers = [];
  const jestMockFiles = [];
  const otherMentions = [];
  for (const [file, record] of byFile) {
    if (record.mocks.length) jestMockFiles.push(file);
    if (!record.imports.length) {
      if (!record.mocks.length) otherMentions.push(file);
      continue;
    }
    importers.push({
      file,
      line: record.imports[0].line,
      owners: ownersOf(file),
      runsIn: runsIn(file),
      specifiers: [...new Set(record.imports.map((entry) => entry.specifier))],
      typeOnly: record.imports.every((entry) => entry.typeOnly),
    });
  }

  const sourceFiles = importers.filter((entry) => entry.runsIn !== 'test');
  const count = (items, keyOf) =>
    items.reduce((totals, item) => {
      for (const key of [keyOf(item)].flat()) totals[key] = (totals[key] ?? 0) + 1;
      return totals;
    }, {});

  const teams = new Map();
  for (const entry of importers) {
    const key = ownerKey(entry.owners);
    const total = teams.get(key) ?? {
      owner: key,
      ...(ownsDependency(entry.owners) ? { ownsDependency: true } : {}),
      ...(isTeam(entry.owners) ? { yourTeam: true } : {}),
      files: 0,
      testFiles: 0,
    };
    total[entry.runsIn === 'test' ? 'testFiles' : 'files'] += 1;
    teams.set(key, total);
  }

  // The given team's files first (the dependency owner's when no team is given), then source before tests.
  const comesFirst = team ? isTeam : ownsDependency;
  const ordered = [...importers].sort(
    (a, b) =>
      Number(comesFirst(b.owners)) - Number(comesFirst(a.owners)) ||
      Number(a.runsIn === 'test') - Number(b.runsIn === 'test') ||
      a.file.localeCompare(b.file)
  );

  return {
    scanComplete,
    sourceFiles: sourceFiles.length,
    testOnlyFiles: importers.length - sourceFiles.length,
    byOwner: [...teams.values()].sort((a, b) => b.files - a.files || b.testFiles - a.testFiles),
    byRuntime: count(sourceFiles, (entry) => entry.runsIn),
    specifiers: count(importers, (entry) => entry.specifiers),
    typeOnlyFiles: importers.filter((entry) => entry.typeOnly).length,
    jestMockFiles,
    otherMentions,
    // One line per file: path:line of the first import | where it runs | owner | anything unusual.
    files: ordered
      .slice(0, maxFiles)
      .map((entry) =>
        [
          `${entry.file}:${entry.line}`,
          entry.runsIn,
          ownerKey(entry.owners),
          ...(entry.typeOnly ? ['type-only import'] : []),
          ...entry.specifiers
            .filter((imported) => imported !== name)
            .map((imported) => `imports ${imported}`),
        ].join(' | ')
      ),
    ...(ordered.length > maxFiles
      ? {
          filesTruncated: `${ordered.length - maxFiles} more files not listed; raise --max-files to see them`,
        }
      : {}),
  };
};

// Every version of the package in pnpm-lock.yaml and which packages pull each one in.
const scanLockfile = (name) => {
  const lockfile = fromRoot('pnpm-lock.yaml');
  if (!fs.existsSync(lockfile)) return undefined;
  const escaped = escapeRegExp(name);
  const packageKey = new RegExp(`^  '?${escaped}@([^:'(]+)`);
  const dependencyLine = new RegExp(`^      '?${escaped}'?:\\s+([^\\s(]+)`);
  const importerLine = new RegExp(`^      '?${escaped}'?:\\s*$`);
  const versions = new Map();
  const requiredBy = (version) =>
    versions.get(version) ?? versions.set(version, new Set()).get(version);

  let section;
  let parent;
  let direct;
  let inImporterEntry = false;
  for (const line of fs.readFileSync(lockfile, 'utf8').split('\n')) {
    const top = line.match(/^([A-Za-z]+):/);
    if (top) section = top[1];
    if (section === 'importers') {
      if (importerLine.test(line)) inImporterEntry = true;
      else if (inImporterEntry) {
        const version = line.match(/^\s{8}version:\s+([^\s(]+)/);
        if (version) {
          direct = version[1];
          requiredBy(direct).add('Kibana package.json');
        }
        if (!/^\s{8}/.test(line)) inImporterEntry = false;
      }
    } else if (section === 'packages') {
      const key = line.match(packageKey);
      if (key) requiredBy(key[1]);
    } else if (section === 'snapshots') {
      const key = line.match(/^  '?((?:@[^/]+\/)?[^@'\s]+)@/);
      if (key) parent = key[1];
      const dependency = line.match(dependencyLine);
      if (dependency && parent) requiredBy(dependency[1]).add(parent);
    }
  }
  return {
    direct,
    versions: [...versions].map(([version, parents]) => ({
      version,
      requiredBy: [...parents].sort(),
    })),
  };
};

// ---------------------------------------------------------------------------
// Assemble
// ---------------------------------------------------------------------------

const prArg = getFlag('--pr');
const packageArgs = getFlags('--package');
if (!prArg && !packageArgs.length) {
  fail(
    'Pass --pr <number|url> or --package <name>. See the usage comment at the top of this file.'
  );
}

if (prArg && packageArgs.length) fail('Pass either --pr or --package, not both.');
if (packageArgs.some((name) => !/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name))) {
  fail('Expected npm package names after --package.');
}

const prData = prArg ? readPr(prArg) : undefined;
const snapshot = prData ? readPrSnapshot(prData) : undefined;
const packages = (
  prData
    ? (snapshot.packages ?? [])
    : [...new Set(packageArgs)].map((name) => ({ name, entries: [] }))
).map(describePackage);
if (snapshot?.internal?.length) {
  notes.push(`Kibana workspace entries omitted: ${snapshot.internal.join(', ')}.`);
}

const ownershipRef =
  prData?.pr.merged_at && snapshot.mergeBase ? snapshot.mergeBase : prData?.pr.base.sha;
const readOwnershipFile = (file) => {
  if (!ownershipRef) return fs.readFileSync(fromRoot(file), 'utf8');
  try {
    return readGitHubFile(file, ownershipRef);
  } catch {
    notes.push(`Could not read ${file} at ${ownershipRef}; PR ownership from it is unavailable.`);
    return undefined;
  }
};
const config = readOwnershipFile('renovate.json');
const renovateRules = config === undefined ? [] : (JSON.parse(config).packageRules ?? []);
codeOwners = loadCodeOwners(readOwnershipFile('.github/CODEOWNERS'));
const knownTeams = new Set(
  [
    ...renovateRules.flatMap((rule) => rule.reviewers ?? []),
    ...(codeOwners ?? []).flatMap(({ teams }) => teams),
  ].map(normalizeTeam)
);

const basedOn = localPackageJson.branch;
const baseBranch = prData?.pr.base.ref ?? basedOn;
const namesPackage = (rule, name) =>
  (rule.matchDepNames ?? []).includes(name) ||
  (rule.matchPackageNames ?? []).includes(name) ||
  (rule.matchDepPatterns ?? []).some((pattern) => new RegExp(pattern).test(name));

// Every reviewer rule that names the package; whether Renovate would open the update is not checked.
const reviewerRulesFor = (name) =>
  renovateRules.filter(
    (rule) =>
      rule.reviewers?.length &&
      (!rule.matchManagers || rule.matchManagers.includes('npm')) &&
      namesPackage(rule, name)
  );

const ownership = packages.map(({ name }) => {
  if (config === undefined) return { package: name, status: 'unverified', owners: [], rules: [] };
  const rules = reviewerRulesFor(name);
  return {
    package: name,
    status: rules.length ? 'assigned' : 'unassigned',
    owners: [...new Set(rules.flatMap(({ reviewers }) => reviewers))].sort(),
    rules,
  };
});
const ownerNames = [...new Set(ownership.flatMap((entry) => entry.owners))];

const ownerTeamsOf = (name) =>
  new Set(ownership.find((entry) => entry.package === name)?.owners.map(normalizeTeam));

const changedFiles = {};
const filesWithOwners = (prData?.files ?? []).map(({ file, previousFile }) => ({
  file,
  owners: [...new Set([...ownersOf(file), ...(previousFile ? ownersOf(previousFile) : [])])],
}));
for (const { file, owners } of filesWithOwners) {
  (changedFiles[ownerKey(owners)] ??= []).push(file);
}

const describeUsage = (name) => {
  const ownerTeams = ownerTeamsOf(name);
  const ownsDependency = (owners) => owners.some((owner) => ownerTeams.has(normalizeTeam(owner)));
  return { package: name, ...scanUsage(name, ownsDependency), lockfile: scanLockfile(name) };
};
const runtimeNameOf = (name) => {
  const nameWithoutTypes = name.slice('@types/'.length);
  return nameWithoutTypes.includes('__')
    ? `@${nameWithoutTypes.replace('__', '/')}`
    : nameWithoutTypes;
};
const usage = [
  ...new Set(
    packages.flatMap(({ name }) =>
      name.startsWith('@types/') ? [name, runtimeNameOf(name)] : [name]
    )
  ),
].map(describeUsage);

// Whether the given team owns the upgrade, or only some of the files involved.
const describeTeam = () => {
  if (!team) return undefined;
  if (config !== undefined && codeOwners && !knownTeams.has(team)) {
    return {
      input: teamInput,
      role: 'unknown',
      reason: `"${teamInput}" is not a team slug used in renovate.json or CODEOWNERS. Ask the user which slug they mean.`,
      similar: [...knownTeams]
        .filter((known) => known.includes(team) || team.includes(known))
        .sort(),
    };
  }
  const ownedPackages = ownership
    .filter(({ owners }) => isTeam(owners))
    .map((entry) => entry.package);
  const changed = filesWithOwners.filter(({ owners }) => isTeam(owners)).map(({ file }) => file);
  const sumOf = (entries, key) => entries.reduce((sum, entry) => sum + entry[key], 0);
  const importing = usage
    .map(({ package: name, byOwner }) => {
      const mine = byOwner.filter((entry) => entry.yourTeam);
      return { package: name, files: sumOf(mine, 'files'), testFiles: sumOf(mine, 'testFiles') };
    })
    .filter(({ files, testFiles }) => files + testFiles > 0);

  const ownershipUnverified = ownership.some(({ status }) => status === 'unverified');
  const decide = () => {
    if (ownedPackages.length) {
      return [
        'owner',
        `A renovate.json reviewer rule names ${team} for ${ownedPackages.join(', ')}.`,
      ];
    }
    if (ownershipUnverified || snapshot?.status === 'unverified') {
      return [
        'unverified',
        'The available PR and Renovate evidence does not establish this team’s role.',
      ];
    }
    if (changed.length) {
      return ['code-owner', `The PR changes ${changed.length} file(s) that ${team} owns.`];
    }
    if (importing.length) {
      return [
        'uses-package',
        prData
          ? `No changed files were attributed to ${team}, but the team imports an affected package.`
          : `${team} imports the package.`,
      ];
    }
    if (
      !codeOwners ||
      usage.some(({ scanComplete }) => !scanComplete) ||
      (prData && (prData.files.length !== prData.pr.changed_files || basedOn !== baseBranch))
    ) {
      return ['unverified', 'File ownership or usage is incomplete for this team.'];
    }
    return [
      'none',
      prData
        ? `No changed files or package imports for ${team} were found in the available evidence.`
        : `No imports for ${team} were found in this checkout.`,
    ];
  };
  const [role, reason] = decide();

  // Renovate rules also carry Team: labels, which name teams differently from the reviewer slugs.
  const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const ruleLabels = [
    ...new Set(
      ownership.flatMap(({ rules }) =>
        rules.flatMap((rule) => [...(rule.labels ?? []), ...(rule.addLabels ?? [])])
      )
    ),
  ];
  const resembling = ruleLabels.filter((label) => {
    const key = squash(label.replace(/^team:/i, ''));
    return (
      /^team:/i.test(label) && key && (squash(team).includes(key) || key.includes(squash(team)))
    );
  });
  if (role !== 'owner' && resembling.length) {
    notes.push(
      `The label ${resembling.join(', ')} resembles ${team}, but labels do not establish ownership. See ownership for the matching reviewer rules.`
    );
  }

  return {
    slug: team,
    role,
    reason,
    ownedPackages,
    reviewRequested: prData
      ? prData.pr.requested_teams.some(({ slug }) => slug === team)
      : undefined,
    changedFiles: changed,
    importingFiles: importing,
  };
};

const head = tryRun('git', ['rev-parse', 'HEAD'])?.trim();
const branch = tryRun('git', ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim();
const onPrHead = prData ? head === prData.pr.head.sha : undefined;
const matchesPrBase = prData && basedOn ? onPrHead || basedOn === prData.pr.base.ref : undefined;
const trackedStatus = tryRun('git', [
  '--no-optional-locks',
  'status',
  '--porcelain',
  '--untracked-files=no',
]);
const trackedChanges = trackedStatus !== undefined ? Boolean(trackedStatus.trim()) : undefined;
if (prData && (!onPrHead || trackedChanges)) {
  notes.push(
    matchesPrBase === false
      ? `The PR targets ${prData.pr.base.ref}, but the local checkout (${branch}) is based on ${basedOn}. Verify usage, lockfile, installed versions and Node against the PR base before using them in a verdict.`
      : `Usage, lockfile and installed versions describe the local checkout (${branch}${trackedChanges ? ', with tracked changes' : ''}). Confirm material findings against the PR head.`
  );
}

const readNvmrc = () => {
  try {
    return fs.readFileSync(fromRoot('.nvmrc'), 'utf8').trim();
  } catch {
    return undefined;
  }
};

const describeBackports = ({ labels, base }) => {
  const backportLabels = labels
    .map(({ name }) => name)
    .filter((name) => name.startsWith('backport:'));
  if (backportLabels.includes('backport:skip') || !backportLabels.length) {
    return { labels: backportLabels, targetBranches: [] };
  }
  try {
    const releaseBranches = JSON.parse(readGitHubFile('versions.json', 'main'))
      .versions.filter(
        ({ branchType, branch: ref }) => branchType === 'release' && ref !== base.ref
      )
      .map(({ branch: ref }) => ref);
    const versionBranches = labels
      .map(({ name }) => name.match(/^v(\d+\.\d+)\.\d+(?:[-+].*)?$/)?.[1])
      .filter(Boolean);
    const allOpen = backportLabels.includes('backport:all-open');
    const targetBranches = allOpen
      ? releaseBranches
      : releaseBranches.filter((ref) => versionBranches.includes(ref));
    if (!allOpen && !targetBranches.length)
      notes.push('No open release branch matched the backport labels; confirm the targets.');
    return { labels: backportLabels, targetBranches };
  } catch {
    notes.push(
      'Could not read the open release branches from main; backport targets are unverified.'
    );
    return { labels: backportLabels, targetBranches: null };
  }
};

const result = {
  owners: ownerNames,
  team: describeTeam(),
  pr: prData && {
    number: prData.number,
    url: prData.pr.html_url,
    title: prData.pr.title,
    author: prData.pr.user.login,
    state: prData.pr.draft ? 'draft' : prData.pr.state,
    base: prData.pr.base.ref,
    baseSha: prData.pr.base.sha,
    head: prData.pr.head.ref,
    headSha: prData.pr.head.sha,
    labels: prData.pr.labels.map((label) => label.name),
    requestedTeams: prData.pr.requested_teams.map(({ slug }) => slug),
    requestedUsers: prData.pr.requested_reviewers.map(({ login }) => login),
    changedFileCount: prData.files.length,
    // Commits by people mean someone already adapted code (or merged main) on this branch.
    humanCommits: prData.commits
      .filter(({ author }) => !/renovate|kibanamachine|\[bot\]/i.test(author ?? ''))
      .map(({ sha, author, message }) => `${sha} ${author}: ${message}`),
  },
  dependencyEvidence: snapshot && { status: snapshot.status, mergeBase: snapshot.mergeBase },
  packages,
  ownershipRef,
  ownership,
  changedFilesByOwner: changedFiles,
  usage,
  backport: prData && describeBackports(prData.pr),
  checkout: {
    branch,
    head,
    basedOn,
    trackedChanges,
    onPrHead,
    matchesPrBase,
    shallowClone: tryRun('git', ['rev-parse', '--is-shallow-repository'])?.trim() === 'true',
    node: process.version,
    nvmrc: readNvmrc(),
  },
  notes,
};

console.log(JSON.stringify(result, null, 2));
