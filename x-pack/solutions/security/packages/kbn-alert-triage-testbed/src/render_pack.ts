/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { streamOf } from './event_builders';
import type { Fields, PackScenario } from './pack';
import { PACK_LABEL } from './pack';
import { reseedContent } from './content_seed';
import { BASE_DAY_MS, DAY_MS, isEarlierOccurrence, planRecords, toRecord } from './render';
import type { PlannedRecord } from './render';
import type { RecurrenceProfile } from './recurrence';
import type { CorpusRecord } from './schema';
import type { Stack } from './stack';

export const PREVIEW_ALERTS = '.internal.preview.alerts-security.alerts-default-*';
const WINDOW_LEAD_DAYS = 30;
const HISTORY_LEAD_DAYS = 400;
// The rendered events have no event.ingested, which many prebuilt rules name as their timestamp override; a bounded window on that field finds nothing.
const EVENT_TIMESTAMP = '@timestamp';
const INTERNAL_HEADERS = { 'x-elastic-internal-origin': 'kibana', 'elastic-api-version': '1' };
export const PUBLIC_HEADERS = { 'elastic-api-version': '2023-10-31' };

const RULE_FIELDS = [
  'name',
  'description',
  'type',
  'language',
  'query',
  'index',
  'severity',
  'risk_score',
  'threat',
  'false_positives',
  'tags',
  'rule_id',
  'version',
  'author',
  'license',
  'references',
  'max_signals',
  'note',
  'setup',
  'related_integrations',
  'required_fields',
  'severity_mapping',
  'risk_score_mapping',
  'timestamp_override',
  'threshold',
  'new_terms_fields',
  'history_window_start',
];

export interface RenderResult {
  records: CorpusRecord[];
  notFired: string[];
  crossFired: string[];
  duplicates: string[];
  previewErrors: string[];
  previewWarnings: string[];
  dropped: string[];
  occurrences: { plannedEarlier: number; firedEarlier: number };
}

export type PrebuiltRule = Fields;

const fetchInstalledRule = async (
  stack: Stack,
  ruleId: string
): Promise<PrebuiltRule | undefined> => {
  try {
    return await stack.kibana(
      'GET',
      `/api/detection_engine/rules?rule_id=${ruleId}`,
      undefined,
      PUBLIC_HEADERS
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('failed with 404')) return undefined;
    throw error;
  }
};

export const fetchPrebuiltRules = async (
  stack: Stack,
  wanted: Set<string>
): Promise<Map<string, PrebuiltRule>> => {
  const found = new Map<string, PrebuiltRule>();
  for (const ruleId of wanted) {
    const installed = await fetchInstalledRule(stack, ruleId);
    if (installed) found.set(ruleId, installed);
  }
  for (let page = 1; found.size < wanted.size && page < 100; page++) {
    const response = await stack.kibana(
      'POST',
      '/internal/detection_engine/prebuilt_rules/installation/_review',
      { page, per_page: 100 },
      INTERNAL_HEADERS
    );
    const rules = (response.rules ?? []) as PrebuiltRule[];
    if (!rules.length) break;
    for (const rule of rules) {
      const id = String(rule.rule_id);
      if (wanted.has(id) && !found.has(id)) found.set(id, rule);
    }
  }
  return found;
};

const daysBack = (anchorMs: number): string =>
  `now-${Math.ceil((Date.now() - anchorMs) / DAY_MS)}d`;

export const previewBody = (
  rule: PrebuiltRule,
  end: string,
  from?: string,
  maxSignals?: number
): Fields => ({
  ...Object.fromEntries(
    RULE_FIELDS.filter((key) => rule[key] != null).map((key) => [key, rule[key]])
  ),
  ...(rule.type === 'new_terms'
    ? {
        timestamp_override: EVENT_TIMESTAMP,
        history_window_start: daysBack(BASE_DAY_MS - HISTORY_LEAD_DAYS * DAY_MS),
      }
    : {}),
  ...(maxSignals ? { max_signals: maxSignals } : {}),
  interval: '1h',
  from: from ?? daysBack(BASE_DAY_MS - WINDOW_LEAD_DAYS * DAY_MS),
  to: 'now',
  enabled: false,
  invocationCount: 1,
  timeframeEnd: end,
});

const bulkLines = (planned: PlannedRecord[]): string[] =>
  planned.flatMap((entry) =>
    entry.events.flatMap((event) => [
      JSON.stringify({ create: { _index: streamOf(entry.scenario.builder), pipeline: '_none' } }),
      JSON.stringify(event),
    ])
  );

export const hitsOf = (response: Fields): Array<{ _source: Record<string, unknown> }> =>
  ((response.hits as Fields | undefined)?.hits ?? []) as Array<{
    _source: Record<string, unknown>;
  }>;

export const previewMessagesOf = (preview: Fields, kind: 'errors' | 'warnings'): string[] =>
  ((preview.logs ?? []) as Array<Record<string, string[] | undefined>>).flatMap(
    (entry) => entry[kind] ?? []
  );

export interface Pruned {
  keepScenarios: Set<string>;
  dropped: string[];
}

export const MAX_PREVIEW_ALERTS = 1000;

export interface PreviewWindow {
  from?: string;
  to?: string;
  entries: PlannedRecord[];
}

const dayStartOf = (timestamp: string): number => {
  const ms = Date.parse(timestamp);
  return ms - (ms % DAY_MS);
};

const isAggregation = (scenario: PackScenario): boolean =>
  scenario.rule.aggregation === true || scenario.rule.type === 'threshold';

export const previewWindowsOf = (
  ownEntries: PlannedRecord[],
  end: string,
  perDay: boolean
): PreviewWindow[] => {
  if (!perDay || !isAggregation(ownEntries[0].scenario)) return [{ entries: ownEntries }];
  const days = new Map<number, PlannedRecord[]>();
  for (const entry of ownEntries) {
    const lastEvent = String(entry.events[entry.events.length - 1]['@timestamp']);
    if (dayStartOf(entry.timestamp) !== dayStartOf(lastEvent)) {
      throw new Error(
        `${entry.key} runs past midnight, so the daily window of its aggregating rule would split it`
      );
    }
    const day = dayStartOf(entry.timestamp);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  const nowMs = Date.parse(end);
  const secondsBefore = (ms: number, round: (value: number) => number): string =>
    `now-${round((nowMs - ms) / 1000)}s`;
  return [...days]
    .sort(([a], [b]) => a - b)
    .map(([day, entries]) => ({
      from: secondsBefore(day, Math.ceil),
      to: secondsBefore(day + DAY_MS - 1000, Math.floor),
      entries,
    }));
};

const MIN_TWINS = 3;
const MIN_TWIN_KINDS = 2;

export const pruneOptional = (planned: PlannedRecord[], firedKeys: Set<string>): Pruned => {
  const byScenario = new Map<string, PlannedRecord[]>();
  for (const entry of planned) {
    byScenario.set(entry.scenario.id, [...(byScenario.get(entry.scenario.id) ?? []), entry]);
  }
  const complete = new Set(
    [...byScenario.entries()]
      .filter(([, entries]) => entries.every((entry) => firedKeys.has(entry.key)))
      .map(([id]) => id)
  );
  const scenarios = [...byScenario.values()].map((entries) => entries[0].scenario);
  const dropped: string[] = [];
  const keepScenarios = new Set<string>();
  for (const ruleId of new Set(scenarios.map((scenario) => scenario.rule.ruleId))) {
    const own = scenarios.filter((scenario) => scenario.rule.ruleId === ruleId);
    if (!own[0].optional) {
      own.forEach((scenario) => keepScenarios.add(scenario.id));
    } else {
      const alive = own.filter((scenario) => complete.has(scenario.id));
      const attackIds = new Set(
        alive.filter((scenario) => scenario.truth === 'attack').map((scenario) => scenario.id)
      );
      const twins = alive.filter(
        (scenario) => scenario.truth === 'benign' && attackIds.has(scenario.baseScenarioId ?? '')
      );
      const attack = attackIds.size > 0;
      const kinds = new Set(twins.map((twin) => twin.variantKind));
      if (attack && twins.length >= MIN_TWINS && kinds.size >= MIN_TWIN_KINDS) {
        alive.forEach((scenario) => keepScenarios.add(scenario.id));
      } else {
        dropped.push(
          `${ruleId}: ${attack ? 'too few twins fired' : 'attack scenario did not fire'}`
        );
      }
    }
  }
  return { keepScenarios, dropped };
};

export const rejectedKeys = (indexed: Fields, planned: PlannedRecord[]): Set<string> => {
  const owners = planned.flatMap((entry) => entry.events.map(() => entry.key));
  const items = (indexed.items ?? []) as Array<Record<string, { error?: unknown }>>;
  return new Set(items.flatMap((item, at) => (Object.values(item)[0]?.error ? [owners[at]] : [])));
};

const labelOf = (source: Record<string, unknown>): string =>
  String((source.labels as Fields | undefined)?.rec ?? '');

const entryOf = (
  source: Record<string, unknown>,
  byKey: Map<string, PlannedRecord>,
  ownEntries: PlannedRecord[]
): PlannedRecord | undefined => {
  const label = labelOf(source);
  if (label) return byKey.get(label);
  const serialized = JSON.stringify(source);
  return ownEntries.find(
    (entry) => entry.attribution && serialized.includes(JSON.stringify(entry.attribution))
  );
};

export const PACK_NAMES = ['main', 'novelty', 'volume'] as const;
export type PackName = (typeof PACK_NAMES)[number];

export const packNameOf = (value: string): PackName => {
  const found = PACK_NAMES.find((name) => name === value);
  if (!found) throw new Error(`--pack must be one of ${PACK_NAMES.join(', ')}, got "${value}"`);
  return found;
};

const isMissing = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('failed with 404');

const countOf = async (stack: Stack, stream: string): Promise<number> =>
  Number((await stack.es('POST', `/${stream}/_count`, { query: { match_all: {} } })).count ?? 0);

const removeOwnEvents = async (stack: Stack, stream: string): Promise<number> => {
  try {
    await stack.es('POST', `/${stream}/_delete_by_query?refresh=true&conflicts=proceed`, {
      query: { term: { 'labels.pack': PACK_LABEL } },
    });
    return await countOf(stack, stream);
  } catch (error) {
    if (isMissing(error)) return 0;
    throw error;
  }
};

export const clearStreams = async (
  stack: Stack,
  streams: string[],
  reset: boolean,
  log: (message: string) => void = () => undefined
): Promise<void> => {
  if (reset) log(`--reset-streams deletes these whole data streams: ${streams.join(', ')}`);
  for (const stream of streams) {
    if (reset) {
      try {
        await stack.es('DELETE', `/_data_stream/${stream}`);
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    } else {
      const left = await removeOwnEvents(stack, stream);
      if (left > 0) {
        throw new Error(
          `${stream} still holds ${left} events after removing the test bed's own. They cannot be told apart from the test bed's events (the stream does not index the label). If the stream holds only test bed data, run again with --reset-streams.`
        );
      }
    }
  }
};

const verifyStreamCounts = async (
  stack: Stack,
  planned: PlannedRecord[],
  rejected: Set<string>
): Promise<void> => {
  const written = new Map<string, number>();
  for (const entry of planned.filter((candidate) => !rejected.has(candidate.key))) {
    const stream = streamOf(entry.scenario.builder);
    written.set(stream, (written.get(stream) ?? 0) + entry.events.length);
  }
  for (const [stream, expected] of written) {
    const actual = await countOf(stack, stream);
    if (actual !== expected) {
      throw new Error(`${stream} holds ${actual} events, this render wrote ${expected}`);
    }
  }
};

export const renderPack = async (
  stack: Stack,
  scenarios: PackScenario[],
  seed: string,
  log: (message: string) => void,
  options: {
    resetStreams?: boolean;
    customRules?: Map<string, PrebuiltRule>;
    enrichment?: boolean;
    recurrence?: RecurrenceProfile;
    contentSeed?: string;
  } = {}
): Promise<RenderResult> => {
  const { customRules = new Map<string, PrebuiltRule>() } = options;
  const prebuilt = await fetchPrebuiltRules(
    stack,
    new Set(
      scenarios.map((scenario) => scenario.rule.ruleId).filter((ruleId) => !customRules.has(ruleId))
    )
  );
  const rules = new Map([...prebuilt, ...customRules]);
  const dropped: string[] = [];
  const usable = scenarios.filter((scenario) => {
    const rule = rules.get(scenario.rule.ruleId);
    const problem = !rule
      ? `prebuilt rule ${scenario.rule.ruleId} is not installed`
      : Number(rule.version) !== scenario.rule.version
        ? `rule ${scenario.rule.ruleId} is version ${rule.version}, scenario ${scenario.id} pins ${scenario.rule.version}`
        : undefined;
    if (problem && !scenario.optional) throw new Error(problem);
    if (problem) dropped.push(problem);
    return !problem;
  });
  const plannedBase = planRecords(usable, {
    enrichment: options.enrichment,
    recurrence: { profile: options.recurrence ?? 'none', seed },
  });
  const planned = options.contentSeed
    ? reseedContent(plannedBase, options.contentSeed)
    : plannedBase;
  const ruleIds = new Set(usable.map((scenario) => scenario.rule.ruleId));
  const recurring = (options.recurrence ?? 'none') !== 'none';

  const streams = [...new Set(usable.map((scenario) => streamOf(scenario.builder)))];
  await clearStreams(stack, streams, options.resetStreams === true, log);
  const indexed = await stack.bulk(bulkLines(planned));
  const rejected = rejectedKeys(indexed, planned);
  if (rejected.size) {
    const required = planned.filter((entry) => rejected.has(entry.key) && !entry.scenario.optional);
    if (required.length) {
      throw new Error(`bulk indexing rejected ${required.map((entry) => entry.key).join(', ')}`);
    }
    dropped.push(...[...rejected].map((key) => `${key}: rejected by Elasticsearch on indexing`));
  }
  await verifyStreamCounts(stack, planned, rejected);
  log(
    `indexed ${planned.reduce((total, entry) => total + entry.events.length, 0)} events into ${streams.length} data streams`
  );

  const records: CorpusRecord[] = [];
  const firedKeys = new Set<string>();
  const crossFired: string[] = [];
  const previewErrors: string[] = [];
  const previewWarnings: string[] = [];
  const byKey = new Map(planned.map((entry) => [entry.key, entry]));
  const end = new Date().toISOString();

  for (const ruleId of ruleIds) {
    await stack.es(
      'POST',
      `/${PREVIEW_ALERTS}/_delete_by_query?refresh=true&conflicts=proceed&ignore_unavailable=true`,
      {
        query: { term: { 'kibana.alert.rule.rule_id': ruleId } },
      }
    );
    const rule = rules.get(ruleId) as PrebuiltRule;
    const ownEntries = planned.filter((entry) => entry.scenario.rule.ruleId === ruleId);
    const windows = previewWindowsOf(ownEntries, end, recurring);
    let alertCount = 0;
    for (const window of windows) {
      await stack.es(
        'POST',
        `/${PREVIEW_ALERTS}/_delete_by_query?refresh=true&conflicts=proceed&ignore_unavailable=true`,
        {
          query: { term: { 'kibana.alert.rule.rule_id': ruleId } },
        }
      );
      const preview = await stack.kibana(
        'POST',
        '/api/detection_engine/rules/preview',
        {
          ...previewBody(rule, end, window.from, MAX_PREVIEW_ALERTS),
          ...(window.to ? { to: window.to, timestamp_override: EVENT_TIMESTAMP } : {}),
        },
        PUBLIC_HEADERS
      );
      for (const message of previewMessagesOf(preview, 'errors')) {
        previewErrors.push(`${ruleId}: ${message.slice(0, 300)}`);
      }
      for (const message of previewMessagesOf(preview, 'warnings')) {
        previewWarnings.push(`${ruleId}: ${message.slice(0, 300)}`);
      }
      await stack.es('POST', `/${PREVIEW_ALERTS}/_refresh`);
      const response = await stack.es('POST', `/${PREVIEW_ALERTS}/_search`, {
        size: MAX_PREVIEW_ALERTS,
        query: { term: { 'kibana.alert.rule.rule_id': ruleId } },
      });
      const hits = hitsOf(response);
      if (hits.length >= MAX_PREVIEW_ALERTS) {
        throw new Error(
          `rule ${ruleId} returned ${hits.length} preview alerts, the most the render can read`
        );
      }
      for (const hit of hits) {
        const entry = entryOf(hit._source, byKey, window.entries);
        if (!entry || entry.scenario.rule.ruleId !== ruleId) {
          crossFired.push(`${ruleId} fired on ${labelOf(hit._source) || 'an unattributed event'}`);
        } else if (!firedKeys.has(entry.key)) {
          firedKeys.add(entry.key);
          records.push(toRecord(entry, hit._source, seed));
        }
      }
      alertCount += hits.length;
    }
    log(`${rule.name}: ${alertCount} alerts`);
  }

  const primaries = planned.filter((entry) => !isEarlierOccurrence(entry));
  const indexedEntries = primaries.filter((entry) => !rejected.has(entry.key));
  const { keepScenarios, dropped: droppedRules } = pruneOptional(
    primaries.filter((entry) => !rejected.has(entry.key) || !entry.scenario.optional),
    firedKeys
  );
  const rejectedScenarios = new Set(
    primaries.filter((entry) => rejected.has(entry.key)).map((entry) => entry.scenario.id)
  );
  const kept = records.filter(
    (record) => keepScenarios.has(record.scenarioId) && !rejectedScenarios.has(record.scenarioId)
  );
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const record of kept) {
    if (seen.has(record.id)) duplicates.push(record.origin);
    seen.add(record.id);
  }
  return {
    records: kept,
    notFired: indexedEntries
      .filter((entry) => !entry.scenario.optional && !firedKeys.has(entry.key))
      .map((entry) => entry.key),
    crossFired,
    duplicates,
    previewErrors,
    previewWarnings,
    dropped: [...dropped, ...droppedRules],
    occurrences: {
      plannedEarlier: planned.filter(
        (entry) => isEarlierOccurrence(entry) && keepScenarios.has(entry.scenario.id)
      ).length,
      firedEarlier: kept.filter(
        (record) => record.occurrence && record.occurrence.index < record.occurrence.total - 1
      ).length,
    },
  };
};
