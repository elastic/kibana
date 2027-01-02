/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { SERVICE_ENVIRONMENT } from '@kbn/apm-types';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { CORE_WEB_VITALS } from '../../../common/core_web_vitals';
import {
  SESSIONS_INDEX_BASE,
  SESSIONS_INDEX_PATTERN,
  SESSIONS_INDEX_TEMPLATE_NAME,
  SESSIONS_MANAGED_BY,
  SESSIONS_VERSION,
} from '../../../common/sessions';
import { SESSION_ATTRIBUTE_FIELDS } from '../../../common/session_attribute_fields';
import { ENVIRONMENT_FIELDS } from '../../../common/otel_data';
import {
  createSessionsIndex,
  dropSessionsIndices,
  getSessionsIndices,
  oldestSessionsWeek,
  planSessionsIndexDrops,
  putSessionsIndexTemplate,
  sessionsIndexMappings,
  sessionsIndexTemplate,
  type SessionDocument,
} from './sessions_index';
import { indexPatternCovers } from './sessions_privileges';

type Client = ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

const BROWSER_INDEX = { indexBase: SESSIONS_INDEX_BASE, indexTemplate: sessionsIndexTemplate };
const NOW = Date.parse('2026-10-27T12:00:00.000Z');

interface MappingNode {
  type?: string;
  properties?: Record<string, MappingNode>;
}

const samples = { count: 4, good: 2, needs_improvement: 1, poor: 1 };

const histogram = { values: [1817], counts: [1] };

/** A summary with every field set, so each one's path can be checked against the mappings. */
const fullDocument: SessionDocument = {
  session: { id: 'session-a', sampling_rate: 0.5 },
  service: { name: 'storefront-web', version: '2.4.0' },
  start_time: '2026-10-27T10:00:00.000Z',
  end_time: '2026-10-27T10:05:00.000Z',
  updated_at: '2026-10-27T10:06:00.000Z',
  duration_ms: 300_000,
  event_count: 20,
  page_view_count: 3,
  page_load_count: 1,
  click_count: 4,
  js_error_count: 2,
  rage_click_count: 2,
  dead_click_count: 1,
  error_click_count: 0,
  frustration_count: 3,
  frustration_targets: ['#buy'],
  frustration_pages: ['/cart'],
  http_request_count: 5,
  http_failed_request_count: 1,
  http_request_duration: { sum_ms: 1250, count: 5 },
  bounced: false,
  has_replay: false,
  entry_page: '/',
  exit_page: '/cart',
  journey: ['/', '/cart'],
  entry_route: '/',
  exit_route: '/cart/{id}',
  journey_routes: ['/', '/cart/{id}'],
  js_error_routes: ['/cart/{id}'],
  failed_request_routes: ['/cart/{id}'],
  environment: 'production',
  kibana_url: 'https://kibana.example.com',
  user: { key: 'ana@example.com' },
  user_agent: { browser: 'Chrome', browser_version: '130', os: 'macOS', device: 'desktop' },
  geo: { country_iso: 'ES', region: 'Madrid', city: 'Madrid' },
  web_vitals: { lcp: 2100, inp: 120, cls: 0.05, fcp: 900, ttfb: 300 },
  web_vital_samples: { lcp: samples, inp: samples, cls: samples, fcp: samples, ttfb: samples },
  web_vital_histograms: {
    lcp: histogram,
    inp: histogram,
    cls: histogram,
    fcp: histogram,
    ttfb: histogram,
  },
  load_time: { p75: 1800, count: 1, histogram },
  search: ['session-a', 'ana@example.com'],
};

// A histogram's `values` and `counts` are one field of type `histogram`.
const isHistogram = (field: object) => 'values' in field && 'counts' in field;

const documentPaths = (value: object, prefix = ''): string[] =>
  Object.entries(value).flatMap(([name, field]) =>
    field !== null && typeof field === 'object' && !Array.isArray(field) && !isHistogram(field)
      ? documentPaths(field, `${prefix}${name}.`)
      : [`${prefix}${name}`]
  );

const mappedPaths = (properties: Record<string, MappingNode>, prefix = ''): string[] =>
  Object.entries(properties).flatMap(([name, mapping]) =>
    mapping.properties ? mappedPaths(mapping.properties, `${prefix}${name}.`) : [`${prefix}${name}`]
  );

const esError = (statusCode: number, type?: string) =>
  new errors.ResponseError({
    statusCode,
    body: type ? { error: { type } } : {},
    headers: {},
    warnings: null,
    meta: {} as never,
  });

describe('sessions index', () => {
  let client: Client;

  beforeEach(() => {
    client = elasticsearchServiceMock.createElasticsearchClient();
  });

  describe('mappings', () => {
    it('maps every field of the summary document, and nothing else', () => {
      expect(mappedPaths(sessionsIndexMappings.properties).sort()).toEqual(
        documentPaths(fullDocument).sort()
      );
      expect(sessionsIndexMappings.dynamic).toBe(false);
    });

    it('maps the samples of each web vital by rating', () => {
      for (const vital of CORE_WEB_VITALS) {
        expect(
          Object.keys(
            sessionsIndexMappings.properties.web_vital_samples.properties[vital].properties
          )
        ).toEqual(['count', 'good', 'needs_improvement', 'poor']);
        expect(sessionsIndexMappings.properties.web_vitals.properties[vital]).toEqual({
          type: 'double',
        });
      }
    });

    it('searches anywhere in a value with a wildcard field', () => {
      expect(sessionsIndexMappings.properties.search).toEqual({ type: 'wildcard' });
    });

    it('maps the frustration counts as numbers, and the frustrated selectors and pages as keywords', () => {
      const { properties } = sessionsIndexMappings;

      for (const field of [
        properties.rage_click_count,
        properties.dead_click_count,
        properties.error_click_count,
        properties.frustration_count,
      ]) {
        expect(field).toEqual({ type: 'long' });
      }
      expect(properties.frustration_targets).toEqual({ type: 'keyword', ignore_above: 1024 });
      expect(properties.frustration_pages).toEqual({ type: 'keyword', ignore_above: 1024 });
    });

    it('bounds the environment, which the browser sets', () => {
      expect(sessionsIndexMappings.properties.environment).toEqual({
        type: 'keyword',
        ignore_above: 1024,
      });
    });

    it('reads the environment fields the raw search of the applications list matches', () => {
      // `service.environment` aliases `resource.attributes.deployment.environment`.
      const rawFieldsByStoredName = ENVIRONMENT_FIELDS.map((field) =>
        field === SERVICE_ENVIRONMENT ? 'resource.attributes.deployment.environment' : field
      );

      expect([...SESSION_ATTRIBUTE_FIELDS.environment].sort()).toEqual(
        rawFieldsByStoredName.sort()
      );
    });
  });

  describe('template', () => {
    it('applies to every version of the sessions index, sorted by start time', () => {
      expect(sessionsIndexTemplate).toEqual(
        expect.objectContaining({
          name: SESSIONS_INDEX_TEMPLATE_NAME,
          index_patterns: [SESSIONS_INDEX_PATTERN],
          _meta: { managed: true, managed_by: SESSIONS_MANAGED_BY, version: SESSIONS_VERSION },
        })
      );
      expect(sessionsIndexTemplate.template?.mappings).toBe(sessionsIndexMappings);
      expect(sessionsIndexTemplate.template?.settings).toEqual({
        'index.sort.field': ['start_time', 'session.id'],
        'index.sort.order': ['desc', 'asc'],
      });
      expect(SESSIONS_INDEX_BASE).toBe(`digital-experience-sessions-browser-${SESSIONS_VERSION}`);
    });

    it('covers the browser sessions indices of every version, and no other platform’s', () => {
      const templateCovers = (index: string): boolean =>
        [sessionsIndexTemplate.index_patterns]
          .flat()
          .some((pattern) => pattern !== undefined && indexPatternCovers(pattern, index));

      expect(templateCovers(`${SESSIONS_INDEX_BASE}-2026.10.26`)).toBe(true);
      expect(templateCovers('digital-experience-sessions-browser-2')).toBe(true);
      expect(templateCovers('digital-experience-sessions-mobile-1')).toBe(false);
    });

    it('puts the template with the given client and signal', async () => {
      const { signal } = new AbortController();

      await putSessionsIndexTemplate(client, BROWSER_INDEX, signal);

      expect(client.indices.putIndexTemplate).toHaveBeenCalledWith(sessionsIndexTemplate, {
        signal,
      });
    });
  });

  describe('createSessionsIndex', () => {
    it("creates this week's index, and says it did", async () => {
      const { signal } = new AbortController();

      expect(await createSessionsIndex(client, BROWSER_INDEX, NOW, signal)).toBe(true);
      expect(client.indices.create).toHaveBeenCalledWith(
        // The Monday of the week holding NOW.
        { index: `${SESSIONS_INDEX_BASE}-2026.10.26` },
        { signal }
      );
    });

    it('says it did not when the index is already there', async () => {
      client.indices.create.mockRejectedValue(esError(400, 'resource_already_exists_exception'));

      expect(await createSessionsIndex(client, BROWSER_INDEX, NOW)).toBe(false);
    });

    it.each([
      ['a 400 of another type', esError(400, 'illegal_argument_exception')],
      ['a 403', esError(403)],
      ['a connection error', new Error('connect ECONNREFUSED')],
    ])('rethrows %s', async (_name, error) => {
      client.indices.create.mockRejectedValue(error);

      await expect(createSessionsIndex(client, BROWSER_INDEX, NOW)).rejects.toBe(error);
    });
  });

  describe('getSessionsIndices', () => {
    it('lists every week of every version of this platform, open or closed', async () => {
      const older = 'digital-experience-sessions-browser-0-2026.10.19';
      const week = `${SESSIONS_INDEX_BASE}-2026.10.26`;
      client.indices.get.mockResolvedValue({ [older]: {}, [week]: {} });
      const { signal } = new AbortController();

      expect(await getSessionsIndices(client, BROWSER_INDEX, signal)).toEqual([older, week]);
      expect(client.indices.get).toHaveBeenCalledWith(
        {
          index: SESSIONS_INDEX_PATTERN,
          allow_no_indices: true,
          expand_wildcards: ['open', 'closed'],
        },
        { signal }
      );
    });
  });

  describe('oldestSessionsWeek', () => {
    const oldest = (indices: string[]) => oldestSessionsWeek(indices, SESSIONS_INDEX_BASE);

    it('is when the oldest week starts, whatever order they come in', () => {
      expect(
        oldest([`${SESSIONS_INDEX_BASE}-2026.10.26`, `${SESSIONS_INDEX_BASE}-2026.10.19`])
      ).toBe(Date.UTC(2026, 9, 19));
    });

    it("skips another platform's weeks, another version's, and any other name", () => {
      expect(
        oldest([
          'digital-experience-sessions-mobile-1-2020.01.06',
          `digital-experience-sessions-browser-${SESSIONS_VERSION + 1}-2020.01.06`,
          `${SESSIONS_INDEX_BASE}-backup`,
          `${SESSIONS_INDEX_BASE}-2026.10.26`,
        ])
      ).toBe(Date.UTC(2026, 9, 26));
    });

    // The task then reaches as far back as it builds them, which is the lookback.
    it('is null without a week of this version', () => {
      expect(oldest([])).toBeNull();
      expect(oldest([SESSIONS_INDEX_BASE])).toBeNull();
    });
  });

  describe('planSessionsIndexDrops', () => {
    const RETENTION_OFF = { enabled: false, periodDays: 30 };
    const RETENTION_ON = { enabled: true, periodDays: 30 };
    const MARGIN_MS = 24 * 60 * 60 * 1000;
    const plan = (indices: string[], retention = RETENTION_OFF) =>
      planSessionsIndexDrops({
        indices,
        indexBase: SESSIONS_INDEX_BASE,
        now: NOW,
        retention,
        marginMs: MARGIN_MS,
      });

    it('drops every week of an older version, whose sessions readers would count twice', () => {
      const older = 'digital-experience-sessions-browser-0-2026.10.26';

      expect(plan([older, `${SESSIONS_INDEX_BASE}-2026.10.26`])).toEqual([older]);
    });

    // A node of this version runs beside one of the next during a rolling upgrade or a rollback.
    it('leaves a newer version alone', () => {
      const newer = `digital-experience-sessions-browser-${SESSIONS_VERSION + 1}-2026.10.26`;

      expect(plan([newer, `${SESSIONS_INDEX_BASE}-2026.10.26`])).toEqual([]);
    });

    it("leaves another platform's indices, and any name no week or version ends", () => {
      expect(
        plan([
          'digital-experience-sessions-mobile-1-2026.10.26',
          'digital-experience-sessions-mobile-1',
          `${SESSIONS_INDEX_BASE}-backup`,
        ])
      ).toEqual([]);
    });

    // The task only ever makes weeks, so a name without one is something a deployment put there.
    it('leaves an index of this platform that names no week', () => {
      expect(plan([SESSIONS_INDEX_BASE, `${SESSIONS_INDEX_BASE}-2026.10.26`])).toEqual([]);
    });

    it('keeps every week of this version while retention is off', () => {
      expect(plan([`${SESSIONS_INDEX_BASE}-2024.01.01`])).toEqual([]);
    });

    it('drops a week once its sessions have all expired, margin included', () => {
      // NOW is 2026-10-27, so 30 days back is 2026-09-27, less a day of margin.
      const expired = `${SESSIONS_INDEX_BASE}-2026.09.14`;
      const partly = `${SESSIONS_INDEX_BASE}-2026.09.21`;

      expect(plan([expired, partly], RETENTION_ON)).toEqual([expired]);
    });
  });

  describe('dropSessionsIndices', () => {
    const options = {
      now: NOW,
      retention: { enabled: true, periodDays: 30 },
      marginMs: 24 * 60 * 60 * 1000,
    };

    it('deletes the planned indices by name', async () => {
      const expired = `${SESSIONS_INDEX_BASE}-2026.09.14`;
      client.indices.get.mockResolvedValue({
        [expired]: {},
        [`${SESSIONS_INDEX_BASE}-2026.10.26`]: {},
      });
      const { signal } = new AbortController();

      expect(await dropSessionsIndices(client, BROWSER_INDEX, options, signal)).toEqual([expired]);
      expect(client.indices.delete).toHaveBeenCalledWith(
        { index: [expired], ignore_unavailable: true },
        { signal }
      );
    });

    it('deletes nothing when no week has expired', async () => {
      client.indices.get.mockResolvedValue({ [`${SESSIONS_INDEX_BASE}-2026.10.26`]: {} });

      expect(await dropSessionsIndices(client, BROWSER_INDEX, options)).toEqual([]);
      expect(client.indices.delete).not.toHaveBeenCalled();
    });
  });
});
