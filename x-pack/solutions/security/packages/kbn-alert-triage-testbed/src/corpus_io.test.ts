/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildManifest, readCorpus, writeCorpus } from './corpus_io';
import { assignSplit } from './split';
import { attackRecord, twinRecord } from './test_helpers';

describe('manifest hash', () => {
  it('does not depend on the order of the records', () => {
    const records = [attackRecord(), twinRecord()];
    expect(buildManifest(records, 's').corpusHash).toBe(
      buildManifest([...records].reverse(), 's').corpusHash
    );
  });

  it('does not depend on key order inside a record', () => {
    const reordered = {
      ...attackRecord(),
      alert: { 'source.ip': '192.0.2.10', 'user.name': 'mallory', 'user.target.name': 'mallory' },
    };
    expect(buildManifest([reordered], 's').corpusHash).toBe(
      buildManifest([attackRecord()], 's').corpusHash
    );
  });

  it('changes when a label changes', () => {
    expect(buildManifest([attackRecord()], 's').corpusHash).not.toBe(
      buildManifest([attackRecord({ truth: 'benign' })], 's').corpusHash
    );
  });

  it('is the same after a write and a read', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testbed-'));
    const written = writeCorpus([attackRecord(), twinRecord()], dir, 's');
    const { records, manifest } = readCorpus(dir);
    expect(manifest).toEqual(written);
    expect(buildManifest(records, 's')).toEqual(written);
  });
});

describe('assignSplit', () => {
  it('is stable for a seed and scenario, and varies with the seed', () => {
    expect(assignSplit('scenario', 'a')).toBe(assignSplit('scenario', 'a'));
    const splits = new Set(
      Array.from({ length: 40 }, (_, n) => assignSplit('scenario', `seed-${n}`))
    );
    expect(splits.size).toBe(2);
  });

  it('puts about the test share of scenarios in test', () => {
    const tests = Array.from({ length: 2000 }, (_, n) => assignSplit(`s-${n}`, 'seed', 0.3)).filter(
      (split) => split === 'test'
    ).length;
    expect(tests / 2000).toBeGreaterThan(0.26);
    expect(tests / 2000).toBeLessThan(0.34);
  });
});
