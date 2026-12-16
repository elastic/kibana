/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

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
