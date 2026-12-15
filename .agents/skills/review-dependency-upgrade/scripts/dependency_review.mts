/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { minimatch } from 'minimatch';
import semver from 'semver';

const sections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
  'resolutions',
] as const;
type Section = (typeof sections)[number] | 'pnpm.overrides';
type Pins = Record<string, string>;
type Manifest = Partial<Record<(typeof sections)[number], Pins>> & { pnpm?: { overrides?: Pins } };
type Change = 'added' | 'removed' | 'major' | 'minor' | 'patch' | 'range' | 'unknown';

interface DependencyPin {
  name: string;
  section: Section;
  key: string;
  value: string;
}

interface DependencyChange {
  section: Section;
  key: string;
  from?: string;
  to?: string;
  change: Change;
}

const nameAtEnd = (key: string) => {
  const segments = key.split('/');
  return segments.at(-2)?.startsWith('@') ? segments.slice(-2).join('/') : (segments.at(-1) ?? key);
};

const packageName = (section: Section, key: string) => {
  if (section === 'resolutions') return nameAtEnd(key);
  if (section === 'pnpm.overrides') {
    const selector = key.split('>').at(-1)?.trim() ?? key;
    return selector.replace(/(?<=.)@.*$/, '');
  }
  return key;
};

const pinsOf = (manifest: Manifest): DependencyPin[] => {
  const entries: Array<[Section, Pins | undefined]> = sections.map((name) => [
    name,
    manifest[name],
  ]);
  entries.push(['pnpm.overrides', manifest.pnpm?.overrides]);
  return entries.flatMap(([section, pins]) =>
    Object.entries(pins ?? {}).map(([key, value]) => ({
      name: packageName(section, key),
      section,
      key,
      value,
    }))
  );
};

const packageSpec = (name: string, value: string) => {
  const alias = value.match(/^npm:((?:@[^/]+\/)?[^@]+)@(.+)$/);
  return alias ? { name: alias[1], version: alias[2] } : { name, version: value };
};

const plainRange = /^([~^]?)(\d+\.\d+\.\d+)$/;

const changeKind = (name: string, from?: string, to?: string): Change => {
  if (from === undefined) return 'added';
  if (to === undefined) return 'removed';
  const oldSpec = packageSpec(name, from);
  const newSpec = packageSpec(name, to);
  if (oldSpec.name !== newSpec.name) return 'unknown';
  const oldRange = oldSpec.version.match(plainRange);
  const newRange = newSpec.version.match(plainRange);
  if (!oldRange || !newRange || oldRange[1] !== newRange[1]) {
    return semver.validRange(oldSpec.version) && semver.validRange(newSpec.version)
      ? 'range'
      : 'unknown';
  }
  const oldVersion = semver.parse(oldRange[2]);
  const newVersion = semver.parse(newRange[2]);
  if (!oldVersion || !newVersion) return 'unknown';
  if (oldVersion.major !== newVersion.major) return 'major';
  if (oldVersion.minor !== newVersion.minor) return 'minor';
  return oldVersion.patch !== newVersion.patch ? 'patch' : 'range';
};

export const diffManifests = (
  before: Manifest,
  after: Manifest
): { packages: Array<{ name: string; entries: DependencyChange[] }>; internal: string[] } => {
  const keyOf = ({ section, key }: DependencyPin) => `${section}:${key}`;
  const oldPins = new Map(pinsOf(before).map((pin) => [keyOf(pin), pin]));
  const newPins = new Map(pinsOf(after).map((pin) => [keyOf(pin), pin]));
  const packages = new Map<string, DependencyChange[]>();
  const internal = new Set<string>();
  for (const id of new Set([...oldPins.keys(), ...newPins.keys()])) {
    const oldPin = oldPins.get(id);
    const newPin = newPins.get(id);
    const pin = newPin ?? oldPin;
    if (!pin || oldPin?.value === newPin?.value) continue;
    const { name, section, key } = pin;
    const from = oldPin?.value;
    const to = newPin?.value;
    const local = (value: string | undefined) => !value || /^(workspace|link|file):/.test(value);
    if (name.startsWith('@kbn/') || (local(from) && local(to))) {
      internal.add(name);
      continue;
    }
    const entries = packages.get(name) ?? [];
    entries.push({ section, key, from, to, change: changeKind(name, from, to) });
    packages.set(name, entries);
  }
  return {
    packages: [...packages].map(([name, entries]) => ({ name, entries })),
    internal: [...internal],
  };
};

export const localPinsFor = (
  manifest: Manifest,
  name: string
): Array<Omit<DependencyPin, 'name'>> =>
  pinsOf(manifest)
    .filter((pin) => pin.name === name)
    .map(({ section, key, value }) => ({ section, key, value }));

export interface RenovateRule {
  description?: string;
  groupName?: string;
  reviewers?: string[];
  labels?: string[];
  addLabels?: string[];
  matchDepNames?: string[];
  matchDepPatterns?: string[];
  matchPackageNames?: string[];
  matchManagers?: string[];
  matchBaseBranches?: string[];
  matchUpdateTypes?: string[];
  allowedVersions?: string;
  enabled?: boolean;
}

interface ReviewContext {
  name: string;
  baseBranch?: string;
  entries: DependencyChange[];
}

type Status = 'assigned' | 'disabled' | 'unassigned' | 'uncertain';
interface Ownership {
  status: Status;
  owners: string[];
  candidates: string[];
  rules: Array<{ rule: RenovateRule; match: 'applies' | 'possible' }>;
}

const supportedMatchers = new Set([
  'matchDepNames',
  'matchDepPatterns',
  'matchPackageNames',
  'matchManagers',
  'matchBaseBranches',
  'matchUpdateTypes',
]);

const matches = (
  patterns: string[] | undefined,
  value: string | undefined
): boolean | undefined => {
  if (!patterns?.length) return true;
  if (!value) return undefined;
  const check = (pattern: string) => {
    const regex = pattern.match(/^\/(.*)\/(i?)$/);
    return regex
      ? new RegExp(regex[1], regex[2]).test(value)
      : pattern === '*' || minimatch(value, pattern, { nocase: true, nonegate: true, dot: true });
  };
  const includes = patterns.filter((pattern) => !pattern.startsWith('!'));
  const excludes = patterns.filter((pattern) => pattern.startsWith('!'));
  return (
    !excludes.some((pattern) => check(pattern.slice(1))) &&
    (!includes.length || includes.some(check))
  );
};

const matchRule = (
  rule: RenovateRule,
  { name, baseBranch }: ReviewContext,
  entry?: DependencyChange
): boolean | undefined => {
  const spec = packageSpec(name, entry?.to ?? entry?.from ?? '');
  const byDep = Boolean(rule.matchDepNames?.length || rule.matchDepPatterns?.length);
  const conditions = [
    !byDep ||
      (rule.matchDepNames?.length && matches(rule.matchDepNames, name)) ||
      (rule.matchDepPatterns ?? []).some((pattern) => new RegExp(pattern).test(name)),
    matches(rule.matchPackageNames, spec.name),
    matches(rule.matchManagers, 'npm'),
    matches(rule.matchBaseBranches, baseBranch),
    // Package-only lookups describe version bumps, not Renovate replacement proposals.
    !entry &&
    rule.matchUpdateTypes?.length &&
    rule.matchUpdateTypes.every((type) => type === 'replacement')
      ? false
      : matches(
          rule.matchUpdateTypes,
          entry && ['major', 'minor', 'patch'].includes(entry.change) ? entry.change : undefined
        ),
  ];
  if (conditions.includes(false)) return false;
  if (Object.keys(rule).some((key) => key.startsWith('match') && !supportedMatchers.has(key))) {
    return undefined;
  }
  if (rule.allowedVersions) {
    const version = semver.valid(spec.version);
    if (!version || !semver.validRange(rule.allowedVersions)) return undefined;
    if (!semver.satisfies(version, rule.allowedVersions)) return false;
  }
  return conditions.includes(undefined) ? undefined : true;
};

const unique = (values: string[]) => [...new Set(values)].sort();
const reviewerKey = (reviewers: string[]) => unique(reviewers).join('\n');

export const resolveOwnership = (rules: RenovateRule[], context: ReviewContext): Ownership => {
  const entries = context.entries.length ? context.entries : [undefined];
  const outcomes = entries.map((entry) => {
    let enabled = true;
    let uncertainEnablement = false;
    const reviewers = new Set<string>();
    let uncertainReviewers = false;
    const matchesForEntry: Ownership['rules'] = [];
    for (const rule of rules) {
      const match = matchRule(rule, context, entry);
      if (match === false) continue;
      if (rule.reviewers?.length) {
        matchesForEntry.push({ rule, match: match ? 'applies' : 'possible' });
        if (rule.enabled !== false && match) reviewers.add(reviewerKey(rule.reviewers));
        if (rule.enabled !== false && !match) uncertainReviewers = true;
      }
      if (rule.enabled !== undefined) {
        if (match) {
          enabled = rule.enabled;
          uncertainEnablement = false;
        } else if (rule.enabled !== enabled) {
          uncertainEnablement = true;
        }
      }
    }
    const status: Status =
      uncertainEnablement || (enabled && (uncertainReviewers || reviewers.size > 1))
        ? 'uncertain'
        : !enabled
          ? 'disabled'
          : reviewers.size
            ? 'assigned'
            : 'unassigned';
    const owners = status === 'assigned' ? ([...reviewers][0]?.split('\n') ?? []) : [];
    return { status, owners, matchesForEntry };
  });
  const first = outcomes[0];
  const agreement = outcomes.every(
    (result) =>
      result.status === first.status && reviewerKey(result.owners) === reviewerKey(first.owners)
  );
  const matchesByRule = new Map<RenovateRule, 'applies' | 'possible'>();
  for (const { matchesForEntry } of outcomes) {
    for (const { rule, match } of matchesForEntry) {
      if (matchesByRule.get(rule) !== 'possible') matchesByRule.set(rule, match);
    }
  }
  return {
    status: agreement ? first.status : 'uncertain',
    owners: agreement ? first.owners : [],
    candidates: unique([...matchesByRule.keys()].flatMap((rule) => rule.reviewers ?? [])),
    rules: [...matchesByRule].map(([rule, match]) => ({ rule, match })),
  };
};
