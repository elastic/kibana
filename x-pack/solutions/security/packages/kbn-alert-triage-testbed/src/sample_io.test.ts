/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { exportLegacySample, importLegacySample } from './sample_io';
import { validateRecords } from './validate';

const WRAPPER = '9a1a2dae-0b5f-4c3d-8305-a268d404c306';

const cloud = (id: string, name: string) => ({
  _id: id,
  _source: {
    '@timestamp': '2026-01-01T00:00:00Z',
    'event.dataset': 'okta.system',
    'user.name': id,
    'kibana.alert.rule.uuid': 'rule-okta',
    'kibana.alert.rule.name': name,
    'context.mitre': 'Privilege Escalation / Valid Accounts; Persistence / Cloud Accounts',
  },
});

const episode = (id: string, withContext: boolean) => ({
  _id: id,
  _source: {
    '@timestamp': '2026-01-02T00:00:00Z',
    'event.dataset': 'endpoint.alerts',
    'process.name': 'powershell.exe',
    'kibana.alert.rule.uuid': WRAPPER,
    'kibana.alert.rule.name': withContext ? 'Suspicious PowerShell' : 'Endpoint Security',
    ...(withContext
      ? {
          'context.rule_description': 'Detects encoded PowerShell.',
          'context.mitre': 'Execution / PowerShell',
        }
      : {}),
  },
});

const truth = (id: string, verdict: string, kind: string, ruleUuid: string, source: string) => ({
  id,
  verdict,
  kind,
  ruleUuid,
  source,
});

const writeLegacy = (dir: string) => {
  const alerts = [
    cloud('c1', 'Okta Admin Role Assigned to User'),
    cloud('c2', 'Okta Admin Role Assigned to User'),
    episode('e1', true),
    episode('e2', false),
    episode('n1', true),
  ];
  const truths = [
    truth('c1', 'true_positive', 'cloud', 'rule-okta', 'Okta Admin Role Assigned to User'),
    truth('c2', 'false_positive', 'cloud', 'rule-okta', 'Okta Admin Role Assigned to User'),
    truth('e1', 'true_positive', 'process', WRAPPER, 'episodes/attacks/ep1alerts.ndjson.gz'),
    truth('e2', 'true_positive', 'file', WRAPPER, 'episodes/attacks/ep1alerts.ndjson.gz'),
    truth('n1', 'false_positive', 'process', WRAPPER, 'episodes/noise/noise1alerts.ndjson'),
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'alerts.ndjson'),
    `${alerts.map((a) => JSON.stringify(a)).join('\n')}\n`
  );
  fs.writeFileSync(
    path.join(dir, 'truth.ndjson'),
    `${truths.map((t) => JSON.stringify(t)).join('\n')}\n`
  );
};

describe('previous sample format', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'testbed-legacy-'));
  const source = path.join(tmp, 'source');
  writeLegacy(source);

  it('round-trips to the same alerts and truth, so the old eval tools read the same sample', () => {
    const out = path.join(tmp, 'out');
    exportLegacySample(importLegacySample(source, 'seed'), out);
    for (const file of ['alerts.ndjson', 'truth.ndjson']) {
      const read = (dir: string) =>
        fs
          .readFileSync(path.join(dir, file), 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
          .sort((a, b) => String(a._id ?? a.id).localeCompare(String(b._id ?? b.id)));
      expect(read(out)).toEqual(read(source));
    }
  });

  it('keeps the truth: true_positive is attack, false_positive is benign', () => {
    const byId = new Map(importLegacySample(source, 'seed').map((r) => [r.id, r]));
    expect(byId.get('c1')?.truth).toBe('attack');
    expect(byId.get('c2')?.truth).toBe('benign');
  });

  it('moves rule context out of the alert so an arm without context cannot see it', () => {
    const record = importLegacySample(source, 'seed').find((r) => r.id === 'e1')!;
    expect(Object.keys(record.alert).some((key) => key.startsWith('context.'))).toBe(false);
    expect(record.rule.description).toBe('Detects encoded PowerShell.');
    expect(record.rule.mitre).toEqual([{ tactic: 'Execution', technique: 'PowerShell' }]);
  });

  it('places cloud alerts by dataset, and tells behavior alerts from the generic wrapper', () => {
    const byId = new Map(importLegacySample(source, 'seed').map((r) => [r.id, r]));
    expect(byId.get('c1')?.kind).toBe('okta');
    expect(byId.get('e1')?.rule.source).toBe('behavior');
    expect(byId.get('e2')?.rule.source).toBe('endpoint_wrapper');
  });

  it('marks every imported label provisional and does not invent a description', () => {
    const records = importLegacySample(source, 'seed');
    expect(records.every((r) => r.provisional)).toBe(true);
    expect(records.find((r) => r.id === 'c1')?.rule.description).toBe('');
    expect(
      validateRecords(records).some((i) => i.code === 'rule_context_missing' && i.recordId === 'c1')
    ).toBe(true);
  });

  it('keeps all alerts of one scenario in one split', () => {
    const records = importLegacySample(source, 'seed');
    const splits = new Map<string, Set<string>>();
    for (const r of records)
      splits.set(r.scenarioId, (splits.get(r.scenarioId) ?? new Set()).add(r.split));
    expect([...splits.values()].every((s) => s.size === 1)).toBe(true);
  });

  it('keeps every alert of a rule in one split, whatever its verdict, so dev and test share no rule', () => {
    const seeds = Array.from({ length: 30 }, (_unused, n) => `seed-${n}`);
    const separated = seeds.filter((seed) => {
      const byId = new Map(importLegacySample(source, seed).map((r) => [r.id, r.split]));
      return byId.get('c1') !== byId.get('c2');
    });
    expect(separated).toEqual([]);
  });

  it('refuses an alert without a truth row', () => {
    const broken = path.join(tmp, 'broken');
    writeLegacy(broken);
    fs.writeFileSync(path.join(broken, 'truth.ndjson'), '');
    expect(() => importLegacySample(broken, 'seed')).toThrow(/no truth row/);
  });
});
