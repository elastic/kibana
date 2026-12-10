/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  connectorsSpecs,
  isSelectedActionEnabled,
  type SelectedActions,
} from '@kbn/connector-specs';
import type {
  AlertRef,
  CheckResult,
  IdentityProposal,
  ResolveResult,
  UntrackableReason,
} from '../types';
import { LOCAL_CONNECTOR_ID } from '../types';
import type { AdapterContext, ProviderAdapter, ReportedCheck } from './types';

export const ELASTIC_V1_ADAPTER_ID = 'elastic_v1';
export const ELASTICSEARCH_CONNECTOR_TYPE_ID = connectorsSpecs.Elasticsearch.metadata.id;

/** Matches the dot-prefixed, hidden alert aliases without `expand_wildcards`. */
const ALERTS_INDEX = '.alerts-*';
const SEARCH_SUB_ACTION = 'search';
/** Active alerts are rewritten on every rule run; one untouched for a day is an orphan. */
export const STALE_AFTER_MS = 24 * 60 * 60_000;
/** Slack posts and alert writes come from different clocks and queues. */
const POST_TIME_TOLERANCE_MS = 2 * 60_000;
const MAX_RESOLVE_CANDIDATES = 20;
const MAX_RULE_CANDIDATES = 50;
const CHECK_CHUNK_SIZE = 100;
/**
 * Well under the poll's budget and the Actions response timeout (60s by default), so a cluster
 * that stops answering costs its own records a transient error instead of the whole poll.
 */
export const CHECK_SEARCH_TIMEOUT_MS = 15_000;

const FIELDS = {
  uuid: 'kibana.alert.uuid',
  instanceId: 'kibana.alert.instance.id',
  ruleId: 'kibana.alert.rule.uuid',
  ruleName: 'kibana.alert.rule.name',
  ruleTypeId: 'kibana.alert.rule.rule_type_id',
  status: 'kibana.alert.status',
  start: 'kibana.alert.start',
  end: 'kibana.alert.end',
  timestamp: '@timestamp',
} as const;

interface AlertDoc {
  uuid?: string;
  instanceId?: string;
  ruleId?: string;
  ruleName?: string;
  ruleTypeId?: string;
  status?: string;
  start?: string;
  end?: string;
  timestamp?: string;
}

/** Reads a field stored either flat (`"kibana.alert.uuid"`) or nested, as alert indices allow both. */
const readField = (source: Record<string, unknown>, path: string): string | undefined => {
  const flat = source[path];
  if (typeof flat === 'string') return flat;
  let current: unknown = source;
  for (const part of path.split('.')) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : undefined;
};

const toAlertDoc = (source: Record<string, unknown>): AlertDoc => ({
  uuid: readField(source, FIELDS.uuid),
  instanceId: readField(source, FIELDS.instanceId),
  ruleId: readField(source, FIELDS.ruleId),
  ruleName: readField(source, FIELDS.ruleName),
  ruleTypeId: readField(source, FIELDS.ruleTypeId),
  status: readField(source, FIELDS.status),
  start: readField(source, FIELDS.start),
  end: readField(source, FIELDS.end),
  timestamp: readField(source, FIELDS.timestamp),
});

const isAccessError = (message: string) =>
  /authentication failed|access denied|security_exception|unauthorized|forbidden|\b40[13]\b/i.test(
    message
  );

const isNotFoundError = (error: unknown, message: string): boolean => {
  const statusCode =
    (error as { output?: { statusCode?: number }; statusCode?: number } | null)?.output
      ?.statusCode ?? (error as { statusCode?: number } | null)?.statusCode;
  return statusCode === 404 || /\bnot found\b|\b404\b/i.test(message);
};

class SearchError extends Error {
  constructor(
    public readonly kind: 'access_denied' | 'transient',
    message: string
  ) {
    super(message);
  }
}

interface SearchResponseData {
  timed_out?: boolean;
  _shards?: { failed?: number };
  hits?: { hits?: Array<{ _source?: unknown }> };
}

/** Runs the connector's read-only `search` action and returns the hits' sources. */
const searchAlerts = async (
  { actionsClient }: AdapterContext,
  connectorId: string,
  query: Record<string, unknown>,
  size: number,
  timeoutMs?: number
): Promise<AlertDoc[]> => {
  let result: Awaited<ReturnType<AdapterContext['actionsClient']['execute']>>;
  let timer: NodeJS.Timeout | undefined;
  try {
    const execution = actionsClient.execute({
      actionId: connectorId,
      params: {
        subAction: SEARCH_SUB_ACTION,
        subActionParams: {
          index: ALERTS_INDEX,
          query,
          size,
          _source: Object.values(FIELDS),
          sort: [{ [FIELDS.timestamp]: { order: 'desc' } }],
        },
      },
    });
    result =
      timeoutMs === undefined
        ? await execution
        : await Promise.race([
            execution,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error(`The search did not respond within ${timeoutMs / 1000}s`)),
                timeoutMs
              );
            }),
          ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SearchError(isAccessError(message) ? 'access_denied' : 'transient', message);
  } finally {
    clearTimeout(timer);
  }
  if (result.status === 'error') {
    const message = result.serviceMessage ?? result.message ?? 'unknown error';
    throw new SearchError(isAccessError(message) ? 'access_denied' : 'transient', message);
  }
  const data = result.data as SearchResponseData | undefined;
  if (data?.timed_out === true) {
    throw new SearchError('transient', 'Elasticsearch search timed out');
  }
  if (typeof data?._shards?.failed === 'number' && data._shards.failed > 0) {
    throw new SearchError(
      'transient',
      `Elasticsearch search returned partial results (${data._shards.failed} failed shard(s))`
    );
  }
  const hits = data?.hits?.hits;
  return (hits ?? []).flatMap(({ _source: source }) =>
    source && typeof source === 'object' ? [toAlertDoc(source as Record<string, unknown>)] : []
  );
};

type ConnectorCheck =
  | { ok: true }
  | { ok: false; kind: 'permanent' | 'access_denied' | 'transient'; detail: string };

/** The connector, when it is an External Elasticsearch connector whose `search` action is on. */
const readableConnector = async (
  { actionsClient }: AdapterContext,
  connectorId: string
): Promise<ConnectorCheck> => {
  try {
    const connector = await actionsClient.get({ id: connectorId });
    if (connector.actionTypeId !== ELASTICSEARCH_CONNECTOR_TYPE_ID) {
      return {
        ok: false,
        kind: 'permanent',
        detail: `connector type ${connector.actionTypeId} cannot read alerts`,
      };
    }
    const selectedActions = connector.config?.selectedActions as SelectedActions;
    if (!isSelectedActionEnabled(SEARCH_SUB_ACTION, selectedActions)) {
      return {
        ok: false,
        kind: 'permanent',
        detail: 'the connector has its search action turned off',
      };
    }
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isAccessError(message)) return { ok: false, kind: 'access_denied', detail: message };
    if (isNotFoundError(error, message)) return { ok: false, kind: 'permanent', detail: message };
    return { ok: false, kind: 'transient', detail: message };
  }
};

/** Elasticsearch filter matching alerts active at `postReceivedAt`, within clock tolerance. */
const activeAtFilter = (postReceivedAt: string): Record<string, unknown>[] => {
  const post = Date.parse(postReceivedAt);
  if (Number.isNaN(post)) return [];
  return [
    {
      range: {
        [FIELDS.start]: { lte: new Date(post + POST_TIME_TOLERANCE_MS).toISOString() },
      },
    },
    {
      bool: {
        should: [
          { bool: { must_not: { exists: { field: FIELDS.end } } } },
          {
            range: {
              [FIELDS.end]: { gte: new Date(post - POST_TIME_TOLERANCE_MS).toISOString() },
            },
          },
        ],
        minimum_should_match: 1,
      },
    },
  ];
};

/** Whether the alert was active when the post arrived, within clock tolerance. */
export const wasActiveAt = (doc: AlertDoc, postReceivedAt: string): boolean => {
  const post = Date.parse(postReceivedAt);
  const start = doc.start ? Date.parse(doc.start) : NaN;
  if (Number.isNaN(post) || Number.isNaN(start)) return false;
  if (start > post + POST_TIME_TOLERANCE_MS) return false;
  if (!doc.end) return true;
  const end = Date.parse(doc.end);
  return Number.isNaN(end) || end >= post - POST_TIME_TOLERANCE_MS;
};

/**
 * Splits an instance identifier into normalized alphanumeric/dot/dash tokens so formatting
 * differences between Slack templates (e.g. `aws / us-east-1`) and ES (`aws,us-east-1`) still
 * match deterministically without risking cross-region false matches.
 */
export const tokenizeInstanceKey = (value: string): string[] =>
  value
    .toLowerCase()
    .split(/[^a-z0-9._-]+/)
    .filter(Boolean);

const instanceTokensMatch = (candidate: string | undefined, proposed: string): boolean => {
  if (!candidate) return false;
  const a = tokenizeInstanceKey(candidate);
  const b = tokenizeInstanceKey(proposed);
  return a.length > 0 && a.length === b.length && a.every((token, index) => token === b[index]);
};

const uniqueActiveByUuid = (docs: AlertDoc[], postReceivedAt: string): AlertDoc[] => {
  const seen = new Map<string, AlertDoc>();
  for (const doc of docs) {
    if (!doc.uuid || !wasActiveAt(doc, postReceivedAt)) continue;
    if (!seen.has(doc.uuid)) seen.set(doc.uuid, doc);
  }
  return [...seen.values()];
};

const readStringMetadata = (
  metadata: IdentityProposal['identifying_metadata'],
  key: string
): string | undefined => {
  const value = metadata[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

const untrackable = (reason: UntrackableReason, detail?: string): ResolveResult => ({
  untrackable: reason,
  ...(detail ? { detail: detail.slice(0, 500) } : {}),
});

const toAlertRef = (connectorId: string, doc: AlertDoc): AlertRef => ({
  adapter: ELASTIC_V1_ADAPTER_ID,
  connector_id: connectorId,
  metadata: {
    alert_uuid: doc.uuid!,
    ...(doc.instanceId ? { instance_id: doc.instanceId } : {}),
    ...(doc.ruleId ? { rule_id: doc.ruleId } : {}),
    ...(doc.ruleName ? { rule_name: doc.ruleName } : {}),
    ...(doc.ruleTypeId ? { rule_type_id: doc.ruleTypeId } : {}),
    ...(doc.start ? { alert_start: doc.start } : {}),
  },
});

/**
 * Maps one alert document to a check result. Only a readable `active` status counts as firing,
 * so a connector that cannot read `kibana.alert.status` never advances the recovery window.
 */
export const toCheckResult = (doc: AlertDoc | undefined, now: number): CheckResult => {
  if (!doc) return { status: 'unknown' };
  const updatedAt = doc.timestamp;
  switch (doc.status) {
    case 'recovered':
      return {
        status: 'recovered',
        ...(doc.end ? { recovered_at: doc.end } : {}),
        ...(updatedAt ? { updated_at: updatedAt } : {}),
      };
    case 'untracked':
      return { status: 'unknown', stop: 'untracked_by_source' };
    case 'active': {
      const updated = updatedAt ? Date.parse(updatedAt) : NaN;
      if (!Number.isNaN(updated) && now - updated > STALE_AFTER_MS) {
        return { status: 'stale', updated_at: updatedAt };
      }
      return { status: 'firing', ...(updatedAt ? { updated_at: updatedAt } : {}) };
    }
    default:
      return { status: 'unknown', ...(updatedAt ? { updated_at: updatedAt } : {}) };
  }
};

const alertUuidOf = (ref: AlertRef): string | undefined => {
  const uuid = ref.metadata.alert_uuid;
  return typeof uuid === 'string' && uuid ? uuid : undefined;
};

const checkErrorOf = (error: unknown): CheckResult => ({
  status: 'error',
  kind:
    error instanceof SearchError && error.kind === 'access_denied' ? 'access_denied' : 'transient',
  message: (error instanceof Error ? error.message : String(error)).slice(0, 500),
});

/**
 * Kibana Alerting v1 alerts (`.alerts-*`) on a remote cluster, read through an External
 * Elasticsearch (`.elasticsearch`) connector. Local alerts are out of scope until the Nightshift
 * service accounts can read `.alerts-*`.
 */
export const elasticV1AlertsAdapter: ProviderAdapter = {
  id: ELASTIC_V1_ADAPTER_ID,
  source: 'elastic',

  async resolve(proposal, { postReceivedAt }, context) {
    const connectorId = proposal.connector_id;
    if (!connectorId || connectorId === LOCAL_CONNECTOR_ID) {
      return untrackable('no_readable_connector', 'alerts on this cluster are not readable yet');
    }
    const alertId = readStringMetadata(proposal.identifying_metadata, 'alert_id');
    const ruleId = readStringMetadata(proposal.identifying_metadata, 'rule_id');
    const instanceKey = readStringMetadata(proposal.identifying_metadata, 'instance_key');
    if (!alertId && !ruleId) return untrackable('insufficient_identity');

    const connector = await readableConnector(context, connectorId);
    if (!connector.ok) {
      if (connector.kind === 'transient') return { transient_error: connector.detail };
      return untrackable(
        connector.kind === 'access_denied' ? 'access_denied' : 'no_readable_connector',
        connector.detail
      );
    }

    const runSearch = async (query: Record<string, unknown>, size: number) => {
      try {
        return { ok: true as const, docs: await searchAlerts(context, connectorId, query, size) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof SearchError && error.kind === 'access_denied') {
          return { ok: false as const, result: untrackable('access_denied', message) };
        }
        return { ok: false as const, result: { transient_error: message.slice(0, 500) } };
      }
    };

    if (alertId) {
      const search = await runSearch(
        { bool: { filter: [{ term: { [FIELDS.uuid]: alertId } }] } },
        MAX_RESOLVE_CANDIDATES
      );
      if (!search.ok) return search.result;
      if (search.docs.length > 0) {
        const active = uniqueActiveByUuid(search.docs, postReceivedAt);
        if (active.length === 0) return untrackable('inconsistent_timing');
        if (active.length > 1)
          return untrackable('ambiguous', `${active.length} alerts were active`);
        return { ref: toAlertRef(connectorId, active[0]) };
      }
      if (!ruleId) return untrackable('not_found');
    }

    const timeFilter = activeAtFilter(postReceivedAt);

    if (ruleId && instanceKey) {
      const exactSearch = await runSearch(
        {
          bool: {
            filter: [
              { term: { [FIELDS.ruleId]: ruleId } },
              { term: { [FIELDS.instanceId]: instanceKey } },
              ...timeFilter,
            ],
          },
        },
        MAX_RESOLVE_CANDIDATES
      );
      if (!exactSearch.ok) return exactSearch.result;
      const exactActive = uniqueActiveByUuid(exactSearch.docs, postReceivedAt);
      if (exactActive.length === 1) return { ref: toAlertRef(connectorId, exactActive[0]) };
      if (exactActive.length > 1) {
        return untrackable('ambiguous', `${exactActive.length} alerts were active`);
      }
    }

    // Rule-active fallback: resolves single-active-instance rules (e.g. ungrouped "query matched"
    // alerts) and reformatted instance keys (e.g. `aws / us-east-1` vs `aws,us-east-1`).
    const ruleSearch = await runSearch(
      {
        bool: {
          filter: [{ term: { [FIELDS.ruleId]: ruleId! } }, ...timeFilter],
        },
      },
      MAX_RULE_CANDIDATES
    );
    if (!ruleSearch.ok) return ruleSearch.result;
    const ruleActive = uniqueActiveByUuid(ruleSearch.docs, postReceivedAt);
    if (ruleActive.length === 0) return untrackable('not_found');

    if (instanceKey) {
      const normalized = ruleActive.filter((doc) =>
        instanceTokensMatch(doc.instanceId, instanceKey)
      );
      if (normalized.length === 1) return { ref: toAlertRef(connectorId, normalized[0]) };
      if (normalized.length > 1) {
        return untrackable('ambiguous', `${normalized.length} alerts matched instance key`);
      }
      return untrackable('not_found');
    }

    if (ruleActive.length > 1) {
      return untrackable('ambiguous', `${ruleActive.length} alerts were active`);
    }
    return { ref: toAlertRef(connectorId, ruleActive[0]) };
  },

  async check(refs, context, now, report) {
    const unchecked: ReportedCheck[] = [];
    const byConnector = new Map<string, Array<{ index: number; uuid: string }>>();
    refs.forEach((ref, index) => {
      const uuid = alertUuidOf(ref);
      if (!ref.connector_id || !uuid) {
        unchecked.push({ index, result: { status: 'unknown' } });
        return;
      }
      byConnector.set(ref.connector_id, [
        ...(byConnector.get(ref.connector_id) ?? []),
        { index, uuid },
      ]);
    });
    const checkConnector = async (
      connectorId: string,
      entries: Array<{ index: number; uuid: string }>
    ) => {
      const connector = await readableConnector(context, connectorId);
      if (!connector.ok) {
        // A deleted connector, or one whose search was turned off, counts toward `access_lost`
        // instead of being retried as transient until the hard cap.
        const result: CheckResult = {
          status: 'error',
          kind: connector.kind === 'transient' ? 'transient' : 'access_denied',
          message: connector.detail.slice(0, 500),
        };
        await report(entries.map(({ index }) => ({ index, result })));
        return;
      }
      for (let i = 0; i < entries.length; i += CHECK_CHUNK_SIZE) {
        const chunk = entries.slice(i, i + CHECK_CHUNK_SIZE);
        const uuids = [...new Set(chunk.map(({ uuid }) => uuid))];
        let results: ReportedCheck[];
        try {
          const docs = await searchAlerts(
            context,
            connectorId,
            { bool: { filter: [{ terms: { [FIELDS.uuid]: uuids } }] } },
            uuids.length * 2,
            CHECK_SEARCH_TIMEOUT_MS
          );
          // Sorted newest first, so the first document of a uuid is its latest state.
          const latest = new Map<string, AlertDoc>();
          for (const doc of docs) {
            if (doc.uuid && !latest.has(doc.uuid)) latest.set(doc.uuid, doc);
          }
          results = chunk.map(({ index, uuid }) => ({
            index,
            result: toCheckResult(latest.get(uuid), now),
          }));
        } catch (error) {
          const result = checkErrorOf(error);
          results = chunk.map(({ index }) => ({ index, result }));
        }
        await report(results);
      }
    };
    if (unchecked.length > 0) await report(unchecked);
    const settled = await Promise.allSettled(
      [...byConnector].map(([connectorId, entries]) => checkConnector(connectorId, entries))
    );
    const failure = settled.find(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected'
    );
    if (failure) throw failure.reason;
  },
};
