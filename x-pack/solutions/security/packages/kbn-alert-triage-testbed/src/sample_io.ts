/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import { sha256 } from './canonical';
import { assignSplit } from './split';
import { CLOUD_KINDS } from './schema';
import type { CorpusRecord, Kind, MitreEntry, Provenance, RuleSource, Variant } from './schema';

export const ENDPOINT_SECURITY_RULE_UUID = '9a1a2dae-0b5f-4c3d-8305-a268d404c306';

const DESCRIPTION_KEY = 'context.rule_description';
const MITRE_KEY = 'context.mitre';
const MITRE_SEPARATOR = '; ';
const TACTIC_SEPARATOR = ' / ';

interface LegacyAlert {
  _id: string;
  _source: Record<string, unknown>;
}

interface LegacyTruth {
  id: string;
  verdict: 'true_positive' | 'false_positive';
  kind: string;
  ruleUuid: string;
  source: string;
}

const readNdjson = <T>(file: string): T[] =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as T);

const kindOf = (legacyKind: string, alert: Record<string, unknown>): Kind => {
  if (legacyKind !== 'cloud') return legacyKind as Kind;
  const dataset = String(alert['event.dataset'] ?? '');
  const prefix = dataset.split('.')[0];
  if (!(CLOUD_KINDS as readonly string[]).includes(prefix)) {
    throw new Error(`cannot place cloud alert with event.dataset "${dataset}"`);
  }
  return prefix as Kind;
};

const parseMitre = (text: unknown): MitreEntry[] =>
  typeof text === 'string' && text
    ? text.split(MITRE_SEPARATOR).map((part) => {
        const at = part.indexOf(TACTIC_SEPARATOR);
        return { tactic: part.slice(0, at), technique: part.slice(at + TACTIC_SEPARATOR.length) };
      })
    : [];

const formatMitre = (mitre: MitreEntry[]): string =>
  mitre
    .map((entry) => `${entry.tactic}${TACTIC_SEPARATOR}${entry.technique}`)
    .join(MITRE_SEPARATOR);

const ruleSourceOf = (ruleUuid: string, description: string): RuleSource => {
  if (ruleUuid !== ENDPOINT_SECURITY_RULE_UUID) return 'custom';
  return description ? 'behavior' : 'endpoint_wrapper';
};

const provenanceOf = (origin: string): Provenance =>
  origin.startsWith('episodes/') ? 'replay' : 'authored';

const variantOf = (truth: LegacyTruth, origin: string): Variant => {
  if (truth.verdict === 'true_positive') return { kind: 'base', changedIndicators: [] };
  if (origin.startsWith('episodes/noise/')) {
    return { kind: 'routine_template', changedIndicators: [], twinClass: 'routine' };
  }
  return { kind: 'lookalike', changedIndicators: [] };
};

export const importLegacySample = (dir: string, seed: string): CorpusRecord[] => {
  const alerts = readNdjson<LegacyAlert>(path.join(dir, 'alerts.ndjson'));
  const truths = new Map(
    readNdjson<LegacyTruth>(path.join(dir, 'truth.ndjson')).map((truth) => [truth.id, truth])
  );

  return alerts.map(({ _id, _source }) => {
    const truth = truths.get(_id);
    if (!truth) throw new Error(`alert ${_id} has no truth row`);
    const {
      [DESCRIPTION_KEY]: description,
      [MITRE_KEY]: mitre,
      ...alert
    } = _source as Record<string, unknown>;
    const descriptionText = typeof description === 'string' ? description : '';
    const ruleName = String(alert['kibana.alert.rule.name'] ?? '');
    const origin = truth.source;
    const scenarioId = `legacy-${sha256(
      [origin, truth.ruleUuid, ruleName, truth.verdict].join('|')
    ).slice(0, 12)}`;
    const isEpisode = origin.startsWith('episodes/');

    return {
      id: _id,
      scenarioId,
      ...(isEpisode ? { chainId: origin } : {}),
      truth: truth.verdict === 'true_positive' ? 'attack' : 'benign',
      provenance: provenanceOf(origin),
      split: assignSplit([truth.ruleUuid, ruleName].join('|'), seed),
      kind: kindOf(truth.kind, alert),
      rule: {
        source: ruleSourceOf(truth.ruleUuid, descriptionText),
        uuid: truth.ruleUuid,
        name: ruleName,
        description: descriptionText,
        mitre: parseMitre(mitre),
      },
      alert,
      variant: variantOf(truth, origin),
      derivedFromContext: false,
      contextTruncated: false,
      provisional: true,
      origin,
    };
  });
};

export const exportLegacySample = (records: CorpusRecord[], dir: string): void => {
  fs.mkdirSync(dir, { recursive: true });
  const alerts: string[] = [];
  const truths: string[] = [];
  for (const record of records.filter((entry) => entry.truth !== 'expected_middle')) {
    const source: Record<string, unknown> = { ...record.alert };
    if (record.rule.description) source[DESCRIPTION_KEY] = record.rule.description;
    if (record.rule.mitre.length) source[MITRE_KEY] = formatMitre(record.rule.mitre);
    alerts.push(JSON.stringify({ _id: record.id, _source: source }));
    const legacyTruth: LegacyTruth = {
      id: record.id,
      verdict: record.truth === 'attack' ? 'true_positive' : 'false_positive',
      kind: (CLOUD_KINDS as readonly string[]).includes(record.kind) ? 'cloud' : record.kind,
      ruleUuid: record.rule.uuid,
      source: record.origin,
    };
    truths.push(JSON.stringify(legacyTruth));
  }
  fs.writeFileSync(path.join(dir, 'alerts.ndjson'), `${alerts.join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'truth.ndjson'), `${truths.join('\n')}\n`);
};
