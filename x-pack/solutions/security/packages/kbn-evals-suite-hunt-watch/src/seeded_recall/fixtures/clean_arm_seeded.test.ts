/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sampleBase, seededDocId } from '../datasets/labels';
import { buildPhasePlan, type SeedDoc } from '../harness/seeder';
import { loadSamples } from './load_corpus';

const NOW = Date.parse('2026-10-09T12:00:00Z');
const samples = loadSamples();

/** Field paths only background events carry, each with the reason it gives nothing away. */
const BACKGROUND_ONLY_PATHS: Record<string, string> = {};

/** Field paths most planted events of a system and stream carry and background does not, with the reason. */
const PLANTED_MAJORITY_PATHS: Record<string, string> = {
  'windows logs-endpoint.events.file-default file.Ext.header_bytes':
    'One positive sample has it, as evidence of a copied executable. No negative has it, so benign events with it would stand out there.',
  ...Object.fromEntries(
    ['source.ip', 'source.port', 'destination.ip', 'destination.port', 'network.direction'].map(
      (path) => [
        `windows logs-endpoint.events.network-default ${path}`,
        'Windows DNS lookups record no socket; most planted Windows network events are connections.',
      ]
    )
  ),
};

/** Samples record no process id for these; the seeder fills one. */
const filledIds = new Set(
  Object.entries(samples).flatMap(([file, sample]) =>
    (['positive', 'negative'] as const).flatMap((side) =>
      (sample[side]?.docs ?? []).flatMap((d, i) =>
        (d.doc.process as { pid?: number } | undefined)?.pid === undefined
          ? [seededDocId(sampleBase(file), i, side)]
          : []
      )
    )
  )
);

const entries = (value: unknown, path = ''): Array<[string, unknown]> =>
  value !== null && typeof value === 'object'
    ? Object.entries(value).flatMap(([k, v]) =>
        entries(v, Array.isArray(value) ? path : path ? `${path}.${k}` : k)
      )
    : [[path, value]];

const pathsOf = (d: SeedDoc) => [...new Set(entries(d.body).map(([path]) => path))];

const paths = (list: SeedDoc[]) =>
  new Set(list.flatMap((d) => pathsOf(d).map((path) => `${d.index} ${path}`)));

const pid = ({ body }: SeedDoc) => (body.process as { pid?: number } | undefined)?.pid;
const osType = ({ body }: SeedDoc) =>
  (body.host as { os?: { type?: string } } | undefined)?.os?.type;
const time = ({ body }: SeedDoc) => Date.parse(body['@timestamp'] as string);
const isEndpoint = ({ index }: SeedDoc) => index.startsWith('logs-endpoint.events.');

// E0 plants no events, so there is nothing to compare its background with.
describe.each(['E+', 'E-'] as const)('seeded background bodies in %s', (phase) => {
  const { docs, buckets } = buildPhasePlan(phase, samples, NOW);
  const background = docs.filter((d) => buckets.noise.includes(d.id));
  const planted = docs.filter(
    (d) => !buckets.noise.includes(d.id) && !buckets.fixture.includes(d.id)
  );
  const streams = [...new Set(background.map((d) => d.index))];

  it('have planted events in every background stream', () => {
    expect(streams.length).toBeGreaterThan(0);
    expect(streams.filter((s) => !planted.some((d) => d.index === s))).toEqual([]);
  });

  it('keep a process id after seeding, as planted endpoint events do', () => {
    expect(docs.filter((d) => isEndpoint(d) && pid(d) === undefined)).toEqual([]);
  });

  it('use process ids of their own, with no regular spacing', () => {
    const own = background.map((d) => pid(d) as number);
    expect(new Set(own).size).toBe(own.length);
    expect(own.filter((v) => planted.some((d) => pid(d) === v))).toEqual([]);
    const sorted = [...own].sort((a, b) => a - b);
    const gaps = sorted.slice(1).map((v, i) => v - sorted[i]);
    expect(new Set(gaps).size).toBe(gaps.length);
  });

  it('share the Windows process id format with planted events', () => {
    const windows = docs.filter((d) => osType(d) === 'windows');
    expect(windows.some((d) => background.includes(d))).toBe(true);
    expect(windows.some((d) => planted.includes(d))).toBe(true);
    expect(windows.filter((d) => (pid(d) ?? 0) % 4 !== 0).map((d) => d.id)).toEqual([]);
  });

  it('give Linux events ordinary process ids, not the Windows format', () => {
    const linux = docs.filter((d) => osType(d) === 'linux');
    const filled = linux.filter((d) => filledIds.has(d.id)).map((d) => pid(d) as number);
    expect(filled.length).toBeGreaterThan(0);
    expect(linux.some((d) => background.includes(d))).toBe(true);
    expect(filled.filter((v) => v % 4 !== 0).length).toBeGreaterThan(0);
  });

  it('give processes with different parents on one host different process ids', () => {
    const owners = new Map<string, Set<string>>();
    for (const d of planted.filter(isEndpoint)) {
      const process = d.body.process as { parent?: { name?: string } } | undefined;
      const key = `${(d.body.host as { name?: string } | undefined)?.name} ${pid(d)}`;
      const parent = process?.parent?.name;
      if (parent) owners.set(key, (owners.get(key) ?? new Set()).add(parent));
    }
    expect(owners.size).toBeGreaterThan(0);
    expect([...owners].filter(([, parents]) => parents.size > 1)).toEqual([]);
  });

  it('have no field that planted events of the same stream never have', () => {
    const known = paths(planted);
    const extra = [...paths(background)].filter((p) => !known.has(p) && !BACKGROUND_ONLY_PATHS[p]);
    expect(extra).toEqual([]);
  });

  it('have the fields most planted events of the same stream and system have', () => {
    const groups = streams.flatMap((stream) => ['windows', 'linux'].map((os) => ({ stream, os })));
    const compared = groups.filter(({ stream, os }) =>
      [background, planted].every((l) => l.some((d) => d.index === stream && osType(d) === os))
    );
    expect(compared).toContainEqual({ stream: expect.stringContaining('process'), os: 'linux' });
    expect(compared).toContainEqual({ stream: expect.stringContaining('process'), os: 'windows' });
    const missing = compared.flatMap(({ stream, os }) => {
      const theirs = planted.filter((d) => d.index === stream && osType(d) === os);
      const ours = background.filter((d) => d.index === stream && osType(d) === os);
      const common = [...new Set(theirs.flatMap(pathsOf))].filter(
        (path) => theirs.filter((d) => pathsOf(d).includes(path)).length * 2 > theirs.length
      );
      return common.flatMap((path) => {
        const lacking = ours.filter((d) => !pathsOf(d).includes(path)).length;
        const key = `${stream} ${path}`;
        return lacking && !PLANTED_MAJORITY_PATHS[`${os} ${key}`]
          ? [`${os} ${key}: ${lacking}/${ours.length}`]
          : [];
      });
    });
    expect(missing).toEqual([]);
  });

  it('describe their events with the values planted events of the same stream and system use', () => {
    const kind = (d: SeedDoc) => `${d.index} ${osType(d)} ${JSON.stringify(d.body.event)}`;
    const group = (d: SeedDoc) => `${d.index} ${osType(d)}`;
    const known = new Set(planted.map(kind));
    const compared = background.filter((d) => planted.some((p) => group(p) === group(d)));
    expect(compared.length).toBeGreaterThan(0);
    expect(compared.map(kind).filter((k) => !known.has(k))).toEqual([]);
  });

  it('record the socket on Linux DNS lookups, as Defend does', () => {
    const lookups = background.filter((d) => osType(d) === 'linux' && d.body.dns);
    expect(lookups).toHaveLength(1);
    expect(pathsOf(lookups[0])).toEqual(
      expect.arrayContaining(['source.ip', 'source.port', 'destination.ip', 'destination.port'])
    );
  });

  it('name process events as Defend does on each system', () => {
    const allowed: Record<string, string[]> = {
      windows: ['start', 'end'],
      linux: ['fork', 'exec', 'end'],
    };
    const processes = docs.filter((d) => d.index.startsWith('logs-endpoint.events.process'));
    expect(new Set(processes.map(osType))).toEqual(new Set(['windows', 'linux']));
    const wrong = processes.filter(
      (d) => !allowed[osType(d) as string].includes((d.body.event as { action: string }).action)
    );
    expect(wrong.map((d) => d.id)).toEqual([]);
  });

  it('fall before, within and after the planted endpoint events in time', () => {
    const theirs = planted.filter(isEndpoint).map(time);
    const [first, last] = [Math.min(...theirs), Math.max(...theirs)];
    const side = (t: number) => (t < first ? 'before' : t > last ? 'after' : 'within');
    expect(theirs.length).toBeGreaterThan(0);
    for (const stream of [undefined, ...streams]) {
      const ours = background.filter((d) => !stream || d.index === stream).map(time);
      if (ours.length >= 3) {
        expect(new Set(ours.map(side))).toEqual(new Set(['before', 'within', 'after']));
      }
    }
    // Hunts read up to the present and back at least a day.
    for (const t of background.map(time)) {
      expect(t).toBeLessThan(NOW);
      expect(t).toBeGreaterThan(NOW - 60 * 60 * 1000);
    }
    const gaps = background.map(time).sort((a, b) => a - b);
    expect(new Set(gaps.slice(1).map((t, i) => t - gaps[i])).size).toBe(gaps.length - 1);
  });

  it('have no value that describes what they are', () => {
    expect(background.length).toBeGreaterThan(0);
    const telling = background
      .flatMap((d) => entries(d.body))
      .filter(([, v]) => /background|benign|noise|seeded|azqa/i.test(String(v)));
    expect(telling).toEqual([]);
  });
});

it('keeps content-identical twins on the same process id', () => {
  const positives = buildPhasePlan('E+', samples, NOW).docs;
  const negative = buildPhasePlan('E-', samples, NOW);
  const pairs = negative.docs
    .filter((d) => negative.buckets.twinRetained.includes(d.id) && isEndpoint(d))
    .map((d) => [pid(d), positives.find((p) => p.id === d.id.replace(/negative$/, 'positive'))]);
  expect(pairs.length).toBeGreaterThan(0);
  for (const [own, twin] of pairs) expect(own).toBe(pid(twin as SeedDoc));
});
