/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { writeArrivalFiles } from './arrival_files';
import { drawArrivals } from './draw_arrivals';
import type { LoadProfile } from './load_profile';
import { validateProfile } from './load_profile';
import type { Lane } from './lanes';
import { attackRecord } from './test_helpers';

const profileOf = (overrides: Partial<LoadProfile> = {}): LoadProfile => ({
  name: 'synthetic',
  hours: 2,
  alertsPerHour: 1000,
  attackAlertShare: { cloud: 0.3, aggregate: 0, process: 0.3, file: 0, registry: 0, library: 0 },
  meanKeySize: 15,
  keySizeSigma: 1.5,
  sameWindow: 0.6,
  sameHour: 0.2,
  burstSize: 1000,
  burstCount: 0,
  kindShares: { cloud: 0.5, aggregate: 0, process: 0.5, file: 0, registry: 0, library: 0 },
  rules: [{ id: 'proc-rule', kind: 'process', severity: 'high', riskScore: 73, weight: 1 }],
  ...overrides,
});

const corpus = (): { records: CorpusRecord[]; lanes: Map<string, Lane> } => {
  const records = Array.from({ length: 40 }, (_, i) =>
    attackRecord({
      id: `r${i}`,
      truth: i % 2 === 0 ? 'attack' : 'benign',
      rule: { ...attackRecord().rule, uuid: `rule-${i % 4}` },
    })
  );
  return {
    records,
    lanes: new Map(
      records.map((record) => [record.id, record.truth === 'benign' ? 'benign' : 'middle'])
    ),
  };
};

describe('draw arrivals', () => {
  it('draws the profile volume and keeps every arrival inside the replay', () => {
    const { records, lanes } = corpus();
    const arrivals = drawArrivals({ profile: profileOf(), records, lanes, seed: 's1' });
    expect(arrivals.length).toBeGreaterThan(1900);
    expect(arrivals.length).toBeLessThan(2100);
    expect(Math.max(...arrivals.map((a) => a.atMs))).toBeLessThan(2 * 3600 * 1000);
    expect(new Set(arrivals.map((a) => a.id)).size).toBe(arrivals.length);
  });

  it('only cloud arrivals carry a filter lane and a corpus record', () => {
    const { records, lanes } = corpus();
    const arrivals = drawArrivals({ profile: profileOf(), records, lanes, seed: 's1' });
    expect(arrivals.filter((a) => a.kind === 'cloud').every((a) => a.lane && a.recordId)).toBe(
      true
    );
    expect(arrivals.filter((a) => a.kind === 'process').every((a) => !a.lane && !a.recordId)).toBe(
      true
    );
  });

  it('follows the profile class mix, not the corpus mix', () => {
    const { records, lanes } = corpus();
    const share = (attack: number): number => {
      const arrivals = drawArrivals({
        profile: profileOf({
          attackAlertShare: {
            cloud: attack,
            aggregate: 0,
            process: 0,
            file: 0,
            registry: 0,
            library: 0,
          },
          kindShares: { cloud: 1, aggregate: 0, process: 0, file: 0, registry: 0, library: 0 },
        }),
        records,
        lanes,
        seed: 's1',
      });
      return arrivals.filter((a) => a.truth === 'attack').length / arrivals.length;
    };
    expect(share(0.05)).toBeLessThan(share(0.5));
    expect(Math.abs(share(0.3) - 0.3)).toBeLessThan(0.12);
  });

  it('is deterministic for one seed and differs between seeds', () => {
    const { records, lanes } = corpus();
    const draw = (seed: string) => drawArrivals({ profile: profileOf(), records, lanes, seed });
    expect(draw('a')).toEqual(draw('a'));
    expect(draw('a')).not.toEqual(draw('b'));
  });

  it('a key lands in one window when sameWindow is 1, and spreads out when it is low', () => {
    const { records, lanes } = corpus();
    const spread = (sameWindow: number): number => {
      const arrivals = drawArrivals({
        profile: profileOf({ sameWindow, sameHour: 0 }),
        records,
        lanes,
        seed: 's1',
      });
      const windows = new Map<string, Set<number>>();
      for (const a of arrivals)
        windows.set(a.keyId, (windows.get(a.keyId) ?? new Set()).add(Math.floor(a.atMs / 300000)));
      return [...windows.values()].reduce((sum, set) => sum + set.size, 0) / windows.size;
    };
    expect(spread(1)).toBe(1);
    expect(spread(0.1)).toBeGreaterThan(1.5);
  });

  it('rejects a profile whose kind shares do not sum to one', () => {
    expect(() =>
      validateProfile(
        profileOf({
          kindShares: { cloud: 0.5, aggregate: 0, process: 0.2, file: 0, registry: 0, library: 0 },
        })
      )
    ).toThrow(/sum to 1/);
  });

  it('writes the files the replayer reads: unique ids, timestamps in order, a rule map', () => {
    const { records, lanes } = corpus();
    const arrivals = drawArrivals({ profile: profileOf(), records, lanes, seed: 's1' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arrivals-'));
    const files = writeArrivalFiles(dir, arrivals, Date.parse('2026-11-15T10:00:00.000Z'));
    const lines = fs
      .readFileSync(files.alerts, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const times = lines.map((line) => Date.parse(line._source['@timestamp']));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(lines.map((line) => line._id)).size).toBe(arrivals.length);
    expect(lines.every((line) => line._source['kibana.alert.rule.uuid'])).toBe(true);
    const truth = fs
      .readFileSync(files.truth, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(truth.map((line) => line.id)).toEqual(lines.map((line) => line._id));
    expect(truth.every((line) => ['true_positive', 'false_positive'].includes(line.verdict))).toBe(
      true
    );
    const ruleMap = JSON.parse(fs.readFileSync(files.ruleMap, 'utf8'));
    expect(Object.keys(ruleMap).length).toBe(new Set(arrivals.map((a) => a.ruleId)).size);
  });
});
