/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { CORE_WEB_VITALS, type CoreWebVital } from '../../../common/core_web_vitals';
import {
  SESSIONS_BUCKET_DAYS,
  SESSIONS_INDEX_PATTERN,
  SESSIONS_INDEX_TEMPLATE_NAME,
  SESSIONS_MANAGED_BY,
  SESSIONS_MAX_KEYWORD_LENGTH,
  SESSIONS_VERSION,
  sessionsIndexFor,
  type SessionsRetention,
} from '../../../common/sessions';

const DAY_MS = 24 * 60 * 60 * 1000;

// `managed` makes the Index Management UI warn before editing or deleting these.
export const sessionsMetaOf = (version: number) => ({
  managed: true,
  managed_by: SESSIONS_MANAGED_BY,
  version,
});
export const SESSIONS_META = sessionsMetaOf(SESSIONS_VERSION);

/**
 * A session's samples of one metric as an Elasticsearch `histogram`: each bucket's value, in
 * ascending order, and how many samples fell in it. Percentile aggregations merge these across
 * sessions, which the per-session p75s can't.
 */
export interface SessionHistogram {
  values: number[];
  counts: number[];
}

export interface WebVitalSamples {
  count: number;
  good: number;
  needs_improvement: number;
  poor: number;
}

/** One session's summary, as the summaries task writes it. */
export interface SessionDocument {
  session: {
    id: string;
    /**
     * The share of sessions EDOT Browser records (`session.sampling_rate`), 1 when it reports none:
     * each recorded session stands for `1 / sampling_rate` sessions in the counts over sessions.
     */
    sampling_rate: number;
  };
  /** The application, and the version its latest event reports. */
  service: { name: string; version?: string | null };
  start_time: string;
  end_time: string;
  /**
   * When the summary was last written, set on every write; `end_time` is the last session
   * activity, which a late event need not move. SLOs sync on it. Mapped without a
   * `SESSIONS_VERSION` bump: an index created before it doesn't map it (only pre-release setups
   * have one), and a session SLO reads nothing from it until it is rebuilt.
   */
  updated_at?: string;
  duration_ms: number;
  event_count: number;
  /** Page loads and in-app navigations, the `browser.navigation` events. */
  page_view_count: number;
  /** Full page loads (`browser.navigation_timing`), as the applications list counts them. */
  page_load_count: number;
  click_count: number;
  /** `exception` events, as the applications list counts JS errors. */
  js_error_count: number;
  /**
   * The p75 of the page loads' load event end in milliseconds, and how many page loads reported
   * one, as the Overview's load time reads them.
   */
  load_time: {
    p75: number | null;
    count: number;
    /** The load times as a histogram, absent when no page load reported one. */
    histogram?: SessionHistogram;
  };
  /** HTTP requests the browser made with a known outcome, and the failed ones. */
  http_request_count: number;
  http_failed_request_count: number;
  /**
   * The total duration in milliseconds of the HTTP requests that report one, and how many did, so
   * that the average latency adds up across sessions.
   */
  http_request_duration: { sum_ms: number; count: number };
  bounced: boolean;
  /**
   * Whether the session has a recorded replay: at least one `elastic.replay.start` record, which
   * session replay writes to `logs-rum.replay.otel-*` once per recorded segment. Absent on a
   * summary written without it, which readers take as unknown, not as `false`. Readers expose it
   * as `hasReplay`.
   */
  has_replay?: boolean;
  /**
   * EDOT Browser frustration signals. Mapped without a `SESSIONS_VERSION` bump: summaries written
   * before them have none, which readers take as 0. An index created before them doesn't map them
   * (`dynamic: false`): rebuilt summaries still carry the counts in `_source`, so the table and
   * detail show them, but the filter, sort, KPI and drill-down find nothing until the index is
   * deleted for the task to rebuild it (only pre-release setups have one).
   */
  rage_click_count?: number;
  dead_click_count?: number;
  error_click_count?: number;
  frustration_count?: number;
  /**
   * CSS selectors of the elements that were frustrated, the `SESSIONS_FRUSTRATION_VALUES` with the
   * most signals.
   */
  frustration_targets?: string[];
  /** Paths of the pages where the session was frustrated, capped the same way. */
  frustration_pages?: string[];
  /**
   * Paths of the journey pages where a JS error, or a failed request, happened: the page viewed
   * last before it. Read from `_source` only, so they are not mapped (`dynamic: false`) and need
   * no `SESSIONS_VERSION` bump; a summary written before them has none.
   */
  js_error_pages?: string[];
  failed_request_pages?: string[];
  entry_page: string | null;
  exit_page: string | null;
  journey: string[];
  /**
   * The entry and exit page and the journey named as Top pages groups pages: by the route the app
   * reports (`/products/{slug}`), or by the path of the URL for a page without one. Mapped without
   * a `SESSIONS_VERSION` bump, like the frustration counts: a summary written before them has
   * none, and an index created before them doesn't map them until it is deleted for the task to
   * rebuild it (only pre-release setups have one).
   */
  entry_route?: string | null;
  exit_route?: string | null;
  journey_routes?: string[];
  /** The routes of the journey pages where a JS error, or a failed request, happened. */
  js_error_routes?: string[];
  failed_request_routes?: string[];
  environment: string | null;
  /**
   * The public base URL of the Kibana that built the summary, when it has one: where the session is
   * opened from another cluster, which searches this one's summaries.
   */
  kibana_url?: string;
  user: { key: string | null };
  user_agent: {
    browser: string | null;
    browser_version: string | null;
    os: string | null;
    device: string | null;
  };
  geo: { country_iso: string | null; region: string | null; city: string | null };
  /** The p75 of each vital's samples in the session. */
  web_vitals: Record<CoreWebVital, number | null>;
  /** The samples of each vital by rating, which add up across sessions, unlike the p75. */
  web_vital_samples: Record<CoreWebVital, WebVitalSamples>;
  /** Each vital's samples as a histogram, like `load_time.histogram`; a vital without any has none. */
  web_vital_histograms: Partial<Record<CoreWebVital, SessionHistogram>>;
  /** Lowercased values the list's search matches anywhere in. */
  search: string[];
}

/**
 * A browser can set a value of any length, and a keyword term over Lucene's 32 KB limit fails the
 * whole bulk request. A longer value stays in `_source` but is not indexed, so it drops out of
 * search and the facets instead of stalling every summary behind it.
 */
export const keyword = { type: 'keyword', ignore_above: SESSIONS_MAX_KEYWORD_LENGTH } as const;
export const count = { type: 'long' } as const;
const histogram = { type: 'histogram' } as const;

const frustrationMappings = {
  rage_click_count: count,
  dead_click_count: count,
  error_click_count: count,
  frustration_count: count,
  frustration_targets: keyword,
  frustration_pages: keyword,
} as const;

export const sessionsIndexMappings = {
  dynamic: false,
  properties: {
    session: { properties: { id: keyword, sampling_rate: { type: 'double' } } },
    service: { properties: { name: keyword, version: keyword } },
    start_time: { type: 'date' },
    end_time: { type: 'date' },
    updated_at: { type: 'date' },
    duration_ms: count,
    event_count: count,
    page_view_count: count,
    page_load_count: count,
    click_count: count,
    js_error_count: count,
    load_time: { properties: { p75: { type: 'double' }, count, histogram } },
    http_request_count: count,
    http_failed_request_count: count,
    http_request_duration: { properties: { sum_ms: { type: 'double' }, count } },
    bounced: { type: 'boolean' },
    has_replay: { type: 'boolean' },
    ...frustrationMappings,
    entry_page: keyword,
    exit_page: keyword,
    journey: keyword,
    entry_route: keyword,
    exit_route: keyword,
    journey_routes: keyword,
    js_error_routes: keyword,
    failed_request_routes: keyword,
    environment: keyword,
    kibana_url: keyword,
    user: { properties: { key: keyword } },
    user_agent: {
      properties: { browser: keyword, browser_version: keyword, os: keyword, device: keyword },
    },
    geo: { properties: { country_iso: keyword, region: keyword, city: keyword } },
    web_vitals: {
      properties: Object.fromEntries(
        CORE_WEB_VITALS.map((name) => [name, { type: 'double' as const }])
      ),
    },
    web_vital_histograms: {
      properties: Object.fromEntries(CORE_WEB_VITALS.map((name) => [name, histogram])),
    },
    web_vital_samples: {
      properties: Object.fromEntries(
        CORE_WEB_VITALS.map((name) => [
          name,
          { properties: { count, good: count, needs_improvement: count, poor: count } },
        ])
      ),
    },
    // `wildcard` finds a term anywhere in a value without scanning every keyword term.
    search: { type: 'wildcard' },
  },
} as const;

export const sessionsIndexTemplate: IndicesPutIndexTemplateRequest = {
  name: SESSIONS_INDEX_TEMPLATE_NAME,
  index_patterns: [SESSIONS_INDEX_PATTERN],
  priority: 200,
  _meta: SESSIONS_META,
  template: {
    settings: {
      'index.sort.field': ['start_time', 'session.id'],
      'index.sort.order': ['desc', 'asc'],
    },
    mappings: sessionsIndexMappings,
  },
};

/** A platform's sessions indices of this version, and the template they are created from. */
export interface SessionsIndex {
  /** This version's indices are `<indexBase>-<week>`, one per week of session starts. */
  indexBase: string;
  indexTemplate: IndicesPutIndexTemplateRequest;
}

/** Puts the index template. Kibana's internal user owns it, as no user needs to manage templates. */
export const putSessionsIndexTemplate = async (
  internalClient: ElasticsearchClient,
  { indexTemplate }: SessionsIndex,
  signal?: AbortSignal
): Promise<void> => {
  await internalClient.indices.putIndexTemplate(indexTemplate, { signal });
};

/**
 * Whether the template a week's index is created from is in place. It has to be before anything is
 * written: Elasticsearch creates the index on the first write, and without the template that index
 * would take dynamic mappings, which nothing repairs until the next version.
 */
export const sessionsIndexTemplateExists = async (
  internalClient: ElasticsearchClient,
  { indexTemplate }: SessionsIndex,
  signal?: AbortSignal
): Promise<boolean> =>
  internalClient.indices.existsIndexTemplate({ name: indexTemplate.name }, { signal });

/**
 * Creates the week's index that a summary starting now would go in, unless it exists. Writing
 * creates a week's index on its own; enabling does it up front so the index is there at once.
 */
export const createSessionsIndex = async (
  client: ElasticsearchClient,
  { indexBase }: SessionsIndex,
  now: number = Date.now(),
  signal?: AbortSignal
): Promise<boolean> => {
  try {
    await client.indices.create({ index: sessionsIndexFor(indexBase, now) }, { signal });
    return true;
  } catch (error) {
    if (isResponseError(error) && error.body?.error?.type === 'resource_already_exists_exception') {
      return false;
    }
    throw error;
  }
};

/** Splits `indexBase` into the platform's name and its version. */
const INDEX_BASE = /^(.+)-(\d+)$/;
/** Splits a week's index into the platform's name, its version and the week it starts. */
const BUCKET_INDEX = /^(.+)-(\d+)-(\d{4})\.(\d{2})\.(\d{2})$/;

/** Every sessions index of this platform, whatever its version. */
export const getSessionsIndices = async (
  client: ElasticsearchClient,
  { indexBase }: SessionsIndex,
  signal?: AbortSignal
): Promise<string[]> => {
  const current = INDEX_BASE.exec(indexBase);
  if (!current) {
    return [];
  }
  const indices = await client.indices.get(
    { index: `${current[1]}-*`, allow_no_indices: true, expand_wildcards: ['open', 'closed'] },
    { signal }
  );
  return Object.keys(indices);
};

/**
 * When the oldest of these weeks starts, in milliseconds since the epoch, or `null` when none of
 * them holds this version's summaries. Retention moves it forward as it drops the weeks behind it.
 */
export const oldestSessionsWeek = (
  indices: readonly string[],
  indexBase: string
): number | null => {
  const current = INDEX_BASE.exec(indexBase);
  if (!current) {
    return null;
  }
  const [, name, version] = current;
  let oldest: number | null = null;
  for (const index of indices) {
    const match = BUCKET_INDEX.exec(index);
    if (!match || match[1] !== name || Number(match[2]) !== Number(version)) {
      continue;
    }
    const [, , , year, month, day] = match;
    const start = Date.UTC(Number(year), Number(month) - 1, Number(day));
    if (oldest === null || start < oldest) {
      oldest = start;
    }
  }
  return oldest;
};

interface PlanParams {
  indices: readonly string[];
  indexBase: string;
  now: number;
  retention: SessionsRetention;
  /** How long after its week a bucket can still be written to, so it is dropped no sooner. */
  marginMs: number;
}

/**
 * Which of a platform's sessions indices can go: every index of an older version, whose summaries
 * readers would otherwise count twice, and, once retention is on, every week whose sessions have
 * all expired. A newer version's indices are left alone, as during a rolling upgrade, or a
 * rollback, a node of this version runs beside one that writes them.
 */
export const planSessionsIndexDrops = ({
  indices,
  indexBase,
  now,
  retention,
  marginMs,
}: PlanParams): string[] => {
  const current = INDEX_BASE.exec(indexBase);
  if (!current) {
    return [];
  }
  const [, name, version] = current;
  // A week holds the sessions that started in it, which end up to `marginMs` after it, so the
  // whole week has expired only once that much more has passed.
  const cutoff = retention.enabled ? now - retention.periodDays * DAY_MS - marginMs : undefined;

  return indices.filter((index) => {
    const match = BUCKET_INDEX.exec(index);
    if (!match) {
      // Not a week of summaries: the task only ever makes those, and dropping one is by name and
      // final, so anything else sharing the prefix is left where a deployment put it.
      return false;
    }
    if (match[1] !== name) {
      return false;
    }
    const [, , indexVersion, year, month, day] = match;
    if (Number(indexVersion) !== Number(version)) {
      return Number(indexVersion) < Number(version);
    }
    if (cutoff === undefined) {
      return false;
    }
    const weekEnd =
      Date.UTC(Number(year), Number(month) - 1, Number(day)) + SESSIONS_BUCKET_DAYS * DAY_MS;
    return weekEnd <= cutoff;
  });
};

/**
 * Drops the sessions indices that can go, by name, as Elasticsearch refuses wildcard deletes by
 * default. Dropping a week costs the same whatever it holds, so retention never scans documents.
 */
export const dropSessionsIndices = async (
  client: ElasticsearchClient,
  sessionsIndex: SessionsIndex,
  { now, retention, marginMs }: Omit<PlanParams, 'indices' | 'indexBase'>,
  signal?: AbortSignal
): Promise<string[]> => {
  const indices = await getSessionsIndices(client, sessionsIndex, signal);
  const drops = planSessionsIndexDrops({
    indices,
    indexBase: sessionsIndex.indexBase,
    now,
    retention,
    marginMs,
  });
  if (drops.length > 0) {
    await client.indices.delete({ index: drops, ignore_unavailable: true }, { signal });
  }
  return drops;
};
