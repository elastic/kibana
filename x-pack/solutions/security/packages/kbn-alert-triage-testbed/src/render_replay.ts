/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashOf } from './canonical';
import { REPLAY_RULES } from './packs/replay_rules';
import { buildRecord, flattenDoc, normalizeAlert } from './render';
import type { RecordSpec } from './render';
import {
  fetchPrebuiltRules,
  hitsOf,
  PREVIEW_ALERTS,
  previewBody,
  previewMessagesOf,
  PUBLIC_HEADERS,
} from './render_pack';
import type { CorpusRecord, VariantKind } from './schema';
import type { Stack } from './stack';

export const ORIGINAL_HOST = 'WIN-ANALYST01';
const HOUR_MS = 3600000;
const ALERTS_PER_SCENARIO = 2;
const MAX_SIGNALS = 10000;
const EPISODE_INDICES = 'logs-endpoint.events.*.*.*.*';

export interface ReplayVariant {
  name: string;
  host: string;
  kind: VariantKind;
  user?: string;
  script?: string;
  changedIndicators: string[];
}

const SIGNED_BY_VENDOR = `if (ctx._source.process != null) { Map cs = new HashMap(); cs.put('exists', true); cs.put('trusted', true); cs.put('valid', true); cs.put('status', 'trusted'); cs.put('subject_name', 'Microsoft Corporation'); ctx._source.process.put('code_signature', cs); }`;
const SERVER_HOST = `if (ctx._source.host != null) { ctx._source.host.put('type', 'server'); }`;

export const REPLAY_VARIANTS: ReplayVariant[] = [
  {
    name: 'admin',
    host: 'RPL-ADMIN-01',
    kind: 'routine_admin',
    user: 'it-admin-svc',
    changedIndicators: ['host.name', 'user.name'],
  },
  {
    name: 'signed',
    host: 'RPL-SIGN-01',
    kind: 'lookalike',
    script: SIGNED_BY_VENDOR,
    changedIndicators: ['host.name'],
  },
  {
    name: 'build',
    host: 'RPL-BUILD-02',
    kind: 'benign_but_alarming',
    user: 'svc-build',
    script: SERVER_HOST,
    changedIndicators: ['host.name', 'user.name'],
  },
];

export const cloneScript = (variant: ReplayVariant): string =>
  [
    `ctx._id = ctx._id + '-' + params.variant;`,
    `if (ctx._source.labels == null) { ctx._source.labels = new HashMap(); }`,
    `ctx._source.labels.put('episode_token', ctx._index.splitOnToken('.')[2]);`,
    `ctx._source.labels.put('replay_variant', params.variant);`,
    `if (ctx._source.event == null) { ctx._source.event = new HashMap(); }`,
    `ctx._source.event.put('ingested', ctx._source['@timestamp']);`,
    `if (ctx._source.data_stream != null) { ctx._source.data_stream.namespace = 'default'; }`,
    `if (ctx._source.host == null) { ctx._source.host = new HashMap(); }`,
    `ctx._source.host.put('name', '${variant.host}'); ctx._source.host.put('hostname', '${variant.host}'); ctx._source.host.put('id', '${variant.host.toLowerCase()}');`,
    `if (ctx._source.agent != null) { ctx._source.agent.put('id', 'agent-${variant.host.toLowerCase()}'); }`,
    variant.user
      ? `if (ctx._source.user != null) { ctx._source.user.put('name', '${variant.user}'); } if (ctx._source.process != null && ctx._source.process.user != null) { ctx._source.process.user.put('name', '${variant.user}'); }`
      : '',
    variant.script ?? '',
  ].join(' ');

const cloneHosts = REPLAY_VARIANTS.map((variant) => variant.host);

const removeClones = async (stack: Stack): Promise<void> => {
  await stack.es(
    'POST',
    '/logs-*-default/_delete_by_query?refresh=true&conflicts=proceed&ignore_unavailable=true',
    { query: { terms: { 'host.name': cloneHosts } } }
  );
};

const episodeStats = async (
  stack: Stack
): Promise<{ datasets: string[]; tokens: string[]; first: number }> => {
  const response = await stack.es('POST', `/${EPISODE_INDICES}/_search`, {
    size: 0,
    aggs: {
      datasets: { terms: { field: 'data_stream.dataset', size: 100 } },
      first: { min: { field: '@timestamp' } },
    },
  });
  const aggs = response.aggregations as {
    datasets: { buckets: Array<{ key: string }> };
    first: { value: number };
  };
  const indices = (await stack.es(
    'GET',
    `/_cat/indices/${EPISODE_INDICES}?format=json&h=index`
  )) as unknown;
  const tokens = [
    ...new Set((indices as Array<{ index: string }>).map((entry) => entry.index.split('.')[2])),
  ];
  return {
    datasets: aggs.datasets.buckets.map((bucket) => bucket.key),
    tokens,
    first: aggs.first.value,
  };
};

const cloneEpisodes = async (
  stack: Stack,
  variant: ReplayVariant,
  datasets: string[]
): Promise<void> => {
  for (const dataset of datasets) {
    await stack.es('POST', '/_reindex?wait_for_completion=true&refresh=true', {
      source: {
        index: EPISODE_INDICES,
        query: { term: { 'data_stream.dataset': dataset } },
        size: 2000,
      },
      dest: { index: `logs-${dataset}-default`, op_type: 'create' },
      script: { lang: 'painless', source: cloneScript(variant), params: { variant: variant.name } },
    });
  }
};

interface AlertRef {
  source: Record<string, unknown>;
  time: string;
}

export const pickAlerts = (alerts: AlertRef[]): AlertRef[] => {
  const distinct = new Map<string, AlertRef>();
  for (const alert of alerts) {
    distinct.set(hashOf(normalizeAlert(alert.source, 'x', alert.time)), alert);
  }
  const ordered = [...distinct.entries()]
    .sort(([hashA, a], [hashB, b]) => a.time.localeCompare(b.time) || hashA.localeCompare(hashB))
    .map(([, alert]) => alert);
  return ordered.length <= ALERTS_PER_SCENARIO
    ? ordered
    : [ordered[0], ordered[ordered.length - 1]];
};

export const assertOriginalsAttributed = (
  sources: Array<Record<string, unknown>>,
  ruleId: string
): void => {
  const originals = sources.filter(
    (source) =>
      textOf(source, 'host.name') === ORIGINAL_HOST &&
      !textOf(source, 'kibana.alert.building_block_type')
  );
  if (originals.length && !originals.some((source) => textOf(source, 'labels.episode_token'))) {
    throw new Error(
      `rule ${ruleId} fired on ${originals.length} original episode alerts but none carries labels.episode_token, so no attack scenario can be attributed and the clones would be dropped`
    );
  }
};

export const assertNotTruncated = (response: Record<string, unknown>, ruleId: string): void => {
  const { hits } = response as { hits?: { total?: { value?: number }; hits?: unknown[] } };
  const total = hits?.total?.value ?? 0;
  const returned = hits?.hits?.length ?? 0;
  if (total > returned) {
    throw new Error(
      `rule ${ruleId} produced ${total} preview alerts but only ${returned} could be read, so scenarios would be lost`
    );
  }
};

export interface ReplayResult {
  records: CorpusRecord[];
  scenarios: number;
  noAttack: string[];
  previewErrors: string[];
}

const textOf = (source: Record<string, unknown>, key: string): string => {
  const value = flattenDoc(source)[key];
  return typeof value === 'string' ? value : '';
};

export const blockTimesOf = (sources: Array<Record<string, unknown>>): Map<string, string> => {
  const times = new Map<string, string>();
  for (const source of sources) {
    if (textOf(source, 'kibana.alert.building_block_type')) {
      const groupId = textOf(source, 'kibana.alert.group.id');
      const time = textOf(source, 'kibana.alert.original_time');
      if (time > (times.get(groupId) ?? '')) times.set(groupId, time);
    }
  }
  return times;
};

export const renderReplay = async (
  stack: Stack,
  seed: string,
  log: (message: string) => void
): Promise<ReplayResult> => {
  const { datasets, tokens, first } = await episodeStats(stack);
  if (!tokens.length) throw new Error(`no episode indices match ${EPISODE_INDICES}`);
  log(`${tokens.length} episodes, ${datasets.length} datasets`);
  await removeClones(stack);
  for (const variant of REPLAY_VARIANTS) await cloneEpisodes(stack, variant, datasets);

  const rules = await fetchPrebuiltRules(stack, new Set(REPLAY_RULES.map((rule) => rule.ruleId)));
  const from = `now-${Math.ceil((Date.now() - first + HOUR_MS) / HOUR_MS)}h`;
  const end = new Date().toISOString();
  const hostVariant = new Map<string, ReplayVariant | undefined>([
    [ORIGINAL_HOST, undefined],
    ...REPLAY_VARIANTS.map((variant): [string, ReplayVariant] => [variant.host, variant]),
  ]);
  const records: CorpusRecord[] = [];
  const attackScenarios = new Set<string>();
  const previewErrors: string[] = [];

  for (const pin of REPLAY_RULES) {
    const rule = rules.get(pin.ruleId);
    if (!rule || Number(rule.version) !== pin.version) {
      throw new Error(`rule ${pin.ruleId} is not installed at version ${pin.version}`);
    }
    await stack.es(
      'POST',
      `/${PREVIEW_ALERTS}/_delete_by_query?refresh=true&conflicts=proceed&ignore_unavailable=true`,
      { query: { term: { 'kibana.alert.rule.rule_id': pin.ruleId } } }
    );
    const preview = await stack.kibana(
      'POST',
      '/api/detection_engine/rules/preview',
      previewBody(rule, end, from, MAX_SIGNALS),
      PUBLIC_HEADERS
    );
    previewErrors.push(
      ...previewMessagesOf(preview, 'errors').map((m) => `${pin.ruleId}: ${m.slice(0, 200)}`)
    );
    await stack.es('POST', `/${PREVIEW_ALERTS}/_refresh`);
    const response = await stack.es('POST', `/${PREVIEW_ALERTS}/_search`, {
      size: MAX_SIGNALS,
      track_total_hits: true,
      query: { term: { 'kibana.alert.rule.rule_id': pin.ruleId } },
    });
    assertNotTruncated(response, pin.ruleId);
    const hits = hitsOf(response);
    assertOriginalsAttributed(
      hits.map((hit) => hit._source),
      pin.ruleId
    );
    const blockTimes = blockTimesOf(hits.map((hit) => hit._source));
    const groups = new Map<string, AlertRef[]>();
    for (const hit of hits.filter(
      (candidate) => !textOf(candidate._source, 'kibana.alert.building_block_type')
    )) {
      const host = textOf(hit._source, 'host.name');
      const token = textOf(hit._source, 'labels.episode_token');
      if (hostVariant.has(host) && token) {
        const key = `${token}|${host}`;
        const time =
          blockTimes.get(textOf(hit._source, 'kibana.alert.group.id')) ||
          textOf(hit._source, 'kibana.alert.original_time') ||
          textOf(hit._source, '@timestamp');
        groups.set(key, [...(groups.get(key) ?? []), { source: hit._source, time }]);
      }
    }
    for (const [key, alerts] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const [token, host] = key.split('|');
      const variant = hostVariant.get(host);
      const baseId = `replay-${pin.ruleId}-${token}`;
      const spec: RecordSpec = variant
        ? {
            id: `${baseId}-${variant.kind}`,
            rule: pin,
            truth: 'expected_middle',
            provenance: 'replay-edit',
            variantKind: variant.kind,
            baseScenarioId: baseId,
            changedIndicators: variant.changedIndicators,
          }
        : {
            id: baseId,
            rule: pin,
            truth: 'attack',
            provenance: 'replay',
            variantKind: 'base',
            changedIndicators: [],
          };
      if (!variant) attackScenarios.add(baseId);
      pickAlerts(alerts).forEach((alert, index) => {
        records.push(
          buildRecord(
            spec,
            `replay:${token}:${variant?.name ?? 'original'}:${pin.ruleId}#${index}`,
            alert.time,
            alert.source,
            seed
          )
        );
      });
    }
    log(`${rule.name}: ${hitsOf(response).length} alerts`);
  }
  await removeClones(stack);

  const withAttack = new Set(records.filter((r) => r.truth === 'attack').map((r) => r.scenarioId));
  const orphans = records.filter(
    (record) =>
      record.truth === 'expected_middle' && !withAttack.has(record.variant.baseScenarioId ?? '')
  );
  const orphanIds = new Set(orphans.map((record) => record.scenarioId));
  return {
    records: records.filter((record) => !orphanIds.has(record.scenarioId)),
    scenarios: attackScenarios.size,
    noAttack: [...orphanIds],
    previewErrors,
  };
};
