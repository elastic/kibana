/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  ALERTS_FILE,
  GENERATED_DAY_START,
  TRUTH_FILE,
  assignLanes,
  readPocArrivals,
} from './arrival_files';
import { profileOfArrivals } from './load_profile';
import { arrivalOf } from './replay_test_helpers';

const HOUR_MS = 3600 * 1000;

const alertLine = (id: string, atMs: number, extra: Record<string, string> = {}): string =>
  JSON.stringify({
    _id: id,
    _source: {
      '@timestamp': new Date(GENERATED_DAY_START + atMs).toISOString(),
      'kibana.alert.rule.uuid': 'rule-1',
      'kibana.alert.severity': 'high',
      'kibana.alert.risk_score': 73,
      'kibana.alert.workflow_status': 'open',
      ...extra,
    },
  });

const truthLine = (id: string, verdict: string, kind = 'cloud'): string =>
  JSON.stringify({ id, verdict, keyId: `key-${id}`, ruleUuid: 'rule-1', kind });

describe('November slice reader', () => {
  it('keeps open alerts inside the slice and drops building blocks, closed alerts and other hours', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poc-'));
    fs.writeFileSync(
      path.join(dir, ALERTS_FILE),
      [
        alertLine('kept', 10 * HOUR_MS + 60000),
        alertLine('block', 10 * HOUR_MS + 60000, { 'kibana.alert.building_block_type': 'default' }),
        alertLine('closed', 10 * HOUR_MS + 60000, { 'kibana.alert.workflow_status': 'closed' }),
        alertLine('early', 9 * HOUR_MS),
        alertLine('late', 12 * HOUR_MS),
      ].join('\n')
    );
    fs.writeFileSync(
      path.join(dir, TRUTH_FILE),
      ['kept', 'block', 'closed', 'early', 'late']
        .map((id) => truthLine(id, 'true_positive'))
        .join('\n')
    );
    return readPocArrivals({ dataDir: dir, startHour: 10, hours: 2 }).then((arrivals) => {
      expect(arrivals.map((a) => a.id)).toEqual(['kept']);
      expect(arrivals[0]).toMatchObject({
        atMs: 60000,
        truth: 'attack',
        kind: 'cloud',
        severity: 'high',
      });
    });
  });
});

describe('lane assignment', () => {
  const rates = {
    benign: { benign: 1, middle: 0, attack: 0 },
    attack: { benign: 0, middle: 0, attack: 1 },
  };

  it('assigns lanes by truth, only for the filter kinds', () => {
    const arrivals = [
      arrivalOf('a', { truth: 'attack' }),
      arrivalOf('b', { truth: 'benign' }),
      arrivalOf('c', { truth: 'benign', kind: 'process' }),
    ];
    const laned = assignLanes(arrivals, rates, ['cloud'], 's');
    expect(laned.map((alert) => alert.lane)).toEqual(['attack', 'benign', undefined]);
  });
});

describe('profile of arrivals', () => {
  it('measures the kind shares and the attack share of each kind', () => {
    const arrivals = [
      arrivalOf('1', { truth: 'attack' }),
      arrivalOf('2', { truth: 'benign' }),
      arrivalOf('3', { truth: 'benign', kind: 'process', ruleId: 'p' }),
      arrivalOf('4', { truth: 'benign', kind: 'process', ruleId: 'p' }),
    ];
    const profile = profileOfArrivals('t', arrivals, 2, {
      meanKeySize: 15,
      keySizeSigma: 1,
      sameWindow: 0.5,
      sameHour: 0.2,
      burstSize: 1000,
      burstCount: 0,
    });
    expect(profile.kindShares.cloud).toBe(0.5);
    expect(profile.attackAlertShare.cloud).toBe(0.5);
    expect(profile.attackAlertShare.process).toBe(0);
    expect(profile.alertsPerHour).toBe(2);
  });
});
