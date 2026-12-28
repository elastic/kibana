/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPhasePlan, type SeedDoc } from '../harness/seeder';
import { loadSamples } from './load_corpus';

const { docs, buckets } = buildPhasePlan('E+', loadSamples(), Date.parse('2026-10-09T12:00:00Z'));
const background = docs.filter((d) => buckets.noise.includes(d.id));
const planted = docs.filter((d) => !buckets.noise.includes(d.id));

/** Field paths only background events carry, each with the reason it gives nothing away. */
const BACKGROUND_ONLY_PATHS: Record<string, string> = {};

const entries = (value: unknown, path = ''): Array<[string, unknown]> =>
  value !== null && typeof value === 'object'
    ? Object.entries(value).flatMap(([k, v]) =>
        entries(v, Array.isArray(value) ? path : path ? `${path}.${k}` : k)
      )
    : [[path, value]];

const paths = (list: SeedDoc[]) =>
  new Set(list.flatMap((d) => entries(d.body).map(([path]) => `${d.index} ${path}`)));

describe('seeded background bodies', () => {
  const pid = ({ body }: SeedDoc) => (body.process as { pid?: number } | undefined)?.pid;

  it('keep a process id after seeding, as planted endpoint events do', () => {
    expect(background.length).toBeGreaterThan(0);
    const endpoint = docs.filter((d) => d.index.startsWith('logs-endpoint.events.'));
    expect(endpoint.filter((d) => pid(d) === undefined)).toEqual([]);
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
    const windows = docs.filter(
      ({ body }) => (body.host as { os?: { type?: string } } | undefined)?.os?.type === 'windows'
    );
    const odd = (list: SeedDoc[]) => list.filter((d) => (pid(d) ?? 0) % 4 !== 0).map((d) => d.id);
    expect(windows.some((d) => background.includes(d))).toBe(true);
    expect(windows.some((d) => planted.includes(d))).toBe(true);
    expect(odd(windows)).toEqual([]);
  });

  it('have no field that planted events of the same stream never have', () => {
    const known = paths(planted);
    const extra = [...paths(background)].filter((p) => !known.has(p) && !BACKGROUND_ONLY_PATHS[p]);
    expect(extra).toEqual([]);
  });

  it('have no value that describes what they are', () => {
    const telling = background
      .flatMap((d) => entries(d.body))
      .filter(([, v]) => /background|benign|noise|seeded|azqa/i.test(String(v)));
    expect(telling).toEqual([]);
  });
});
