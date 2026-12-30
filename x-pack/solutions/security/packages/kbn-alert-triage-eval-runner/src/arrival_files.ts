/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import type { Lane } from './lanes';
import { unitOf } from './replay_rng';
import { QUEUE_KINDS, SEVERITIES } from './replay_types';
import type { Arrival, QueueKind, ReplayTruth, Severity } from './replay_types';

export const ALERTS_FILE = 'alerts.ndjson';
export const TRUTH_FILE = 'truth.ndjson';
export const RULE_MAP_FILE = 'rule_map.json';
export const GENERATED_DAY_START = Date.parse('2026-11-15T00:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

interface PocAlertSource {
  '@timestamp': string;
  'kibana.alert.rule.uuid': string;
  'kibana.alert.severity': string;
  'kibana.alert.risk_score': number;
  'kibana.alert.workflow_status'?: string;
  'kibana.alert.building_block_type'?: string;
}

interface PocAlertLine {
  _id: string;
  _source: PocAlertSource;
}

interface PocTruthLine {
  id: string;
  verdict: 'true_positive' | 'false_positive';
  keyId: string;
  ruleUuid: string;
  kind: string;
}

export interface PocSlice {
  dataDir: string;
  startHour: number;
  hours: number;
}

const isQueueKind = (kind: string): kind is QueueKind =>
  (QUEUE_KINDS as readonly string[]).includes(kind);
const isSeverity = (value: string): value is Severity =>
  (SEVERITIES as readonly string[]).includes(value);

const readLines = async <T>(file: string, onLine: (value: T) => void): Promise<void> => {
  const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.trim()) onLine(JSON.parse(line) as T);
  }
};

export const readPocArrivals = async ({
  dataDir,
  startHour,
  hours,
}: PocSlice): Promise<Arrival[]> => {
  const truth = new Map<string, PocTruthLine>();
  await readLines<PocTruthLine>(path.join(dataDir, TRUTH_FILE), (line) => truth.set(line.id, line));
  const start = GENERATED_DAY_START + startHour * HOUR_MS;
  const end = start + hours * HOUR_MS;
  const arrivals: Arrival[] = [];
  await readLines<PocAlertLine>(path.join(dataDir, ALERTS_FILE), ({ _id: id, _source: source }) => {
    const at = Date.parse(source['@timestamp']);
    const line = truth.get(id);
    const open =
      at >= start &&
      at < end &&
      !source['kibana.alert.building_block_type'] &&
      source['kibana.alert.workflow_status'] !== 'closed';
    if (open && line && isQueueKind(line.kind) && isSeverity(source['kibana.alert.severity'])) {
      arrivals.push({
        id,
        atMs: at - start,
        ruleId: source['kibana.alert.rule.uuid'],
        severity: source['kibana.alert.severity'],
        riskScore: source['kibana.alert.risk_score'],
        kind: line.kind,
        keyId: line.keyId,
        truth: line.verdict === 'true_positive' ? 'attack' : 'benign',
      });
    }
  });
  return arrivals;
};

export interface LaneRates {
  benign: Record<Lane, number>;
  attack: Record<Lane, number>;
}

export const assignLanes = (
  arrivals: readonly Arrival[],
  rates: LaneRates,
  kinds: readonly QueueKind[],
  seed: string
): Arrival[] =>
  arrivals.map((alert) => {
    if (!kinds.includes(alert.kind)) return alert;
    const row = alert.truth === 'attack' ? rates.attack : rates.benign;
    const roll = unitOf(`${seed}:lane:${alert.id}`);
    const lane: Lane =
      roll < row.benign ? 'benign' : roll < row.benign + row.middle ? 'middle' : 'attack';
    return { ...alert, lane };
  });

export interface ArrivalFileSet {
  alerts: string;
  truth: string;
  ruleMap: string;
}

const verdictOf = (truth: ReplayTruth): PocTruthLine['verdict'] =>
  truth === 'attack' ? 'true_positive' : 'false_positive';

export const writeArrivalFiles = (
  outDir: string,
  arrivals: readonly Arrival[],
  startMs: number = GENERATED_DAY_START
): ArrivalFileSet => {
  fs.mkdirSync(outDir, { recursive: true });
  const sorted = [...arrivals].sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
  const alerts = path.join(outDir, ALERTS_FILE);
  const truth = path.join(outDir, TRUTH_FILE);
  const ruleMap = path.join(outDir, RULE_MAP_FILE);
  fs.writeFileSync(
    alerts,
    `${sorted
      .map((alert) => {
        const source: PocAlertSource & Record<string, string | number> = {
          '@timestamp': new Date(startMs + alert.atMs).toISOString(),
          'kibana.alert.uuid': alert.id,
          'kibana.alert.rule.uuid': alert.ruleId,
          'kibana.alert.severity': alert.severity,
          'kibana.alert.risk_score': alert.riskScore,
          'kibana.alert.status': 'active',
          'kibana.alert.workflow_status': 'open',
        };
        return JSON.stringify({ _id: alert.id, _source: source });
      })
      .join('\n')}\n`
  );
  fs.writeFileSync(
    truth,
    `${sorted
      .map((alert) =>
        JSON.stringify({
          id: alert.id,
          verdict: verdictOf(alert.truth),
          variant: null,
          benign: null,
          keyId: alert.keyId,
          ruleUuid: alert.ruleId,
          kind: alert.kind,
        })
      )
      .join('\n')}\n`
  );
  fs.writeFileSync(
    ruleMap,
    `${JSON.stringify(Object.fromEntries([...new Set(sorted.map((alert) => alert.ruleId))].map((id) => [id, id])), null, 2)}\n`
  );
  return { alerts, truth, ruleMap };
};
