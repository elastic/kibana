/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { AGENT_ID, GROUP_ID, MD5 } from './test_helpers';
import {
  AddThreatCommentInputSchema,
  AgentInputSchema,
  CreateIocInputSchema,
  DownloadFileInputSchema,
  GetJobInputSchema,
  GetJobResultsInputSchema,
  GroupInputSchema,
  ListAlertsInputSchema,
  ListIocSourcesInputSchema,
  ListProcessesInputSchema,
  ListThreatsInputSchema,
  SearchEndpointsInputSchema,
  SearchForIndicatorInputSchema,
  SearchTelemetryInputSchema,
  UpdateThreatStatusInputSchema,
} from './types';

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);

const ID_MESSAGE = 'Use letters, digits, hyphens and underscores only.';
const DATE_MESSAGE =
  'Use an ISO 8601 date and time with a time zone, for example 2026-01-31T09:00:00Z.';
const IP_MESSAGE = 'Use an IPv4 or IPv6 address.';
const TYPE_MESSAGE = 'Use letters, digits and underscores only.';
const HASH_MESSAGE =
  'Give a whole MD5, SHA-1 or SHA-256 hash: 32, 40 or 64 hexadecimal characters.';

describe('HarfangLab EDR input schemas', () => {
  it.each([AGENT_ID, '42', 'aB3_dE-f9_x'])('accepts the id %s', (id) => {
    expect(ok(AgentInputSchema, { agentId: id })).toBe(true);
    expect(ok(GroupInputSchema, { groupId: id })).toBe(true);
    expect(ok(GetJobInputSchema, { jobId: id, kind: 'file' })).toBe(true);
    expect(ok(CreateIocInputSchema, { sourceId: id, type: 'url', value: 'a' })).toBe(true);
  });
  it.each(['', '..', 'a/b', 'a b', 'x'.repeat(65)])('refuses the id %j', (id) => {
    expect(ok(AgentInputSchema, { agentId: id })).toBe(false);
    expect(ok(GroupInputSchema, { groupId: id })).toBe(false);
    expect(ok(GetJobInputSchema, { jobId: id, kind: 'file' })).toBe(false);
  });
  it.each(['..', 'a/b'])('says which characters the id %j may have', (id) => {
    expect(messages(AgentInputSchema, { agentId: id })).toEqual([ID_MESSAGE]);
    expect(messages(GroupInputSchema, { groupId: id })).toEqual([ID_MESSAGE]);
    expect(messages(GetJobResultsInputSchema, { jobId: id, kind: 'file' })).toEqual([ID_MESSAGE]);
    expect(messages(CreateIocInputSchema, { sourceId: id, type: 'url', value: 'a' })).toEqual([
      ID_MESSAGE,
    ]);
  });

  it('fills the defaults', () => {
    expect(SearchEndpointsInputSchema.parse({})).toEqual({ limit: 20, offset: 0 });
    expect(UpdateThreatStatusInputSchema.parse({ threatIds: [12], status: 'closed' })).toEqual({
      threatIds: [12],
      status: 'closed',
      updateAlerts: false,
    });
    expect(ListProcessesInputSchema.parse({ agentId: AGENT_ID })).toEqual({
      agentId: AGENT_ID,
      includeConnections: false,
      includeSignatures: false,
    });
    expect(CreateIocInputSchema.parse({ sourceId: '7', type: 'hash', value: MD5 })).toEqual({
      sourceId: '7',
      type: 'hash',
      value: MD5,
      detect: true,
      block: false,
      quarantine: false,
    });
  });

  it.each([0, 101, 1.5])('refuses a page of %s rows', (limit) => {
    expect(ok(ListAlertsInputSchema, { limit })).toBe(false);
  });
  it.each([-1, 1_000_001, 1.5])('refuses the offset %s', (offset) => {
    expect(ok(ListAlertsInputSchema, { offset })).toBe(false);
  });
  it.each(['2026-01-31T09:00:00Z', '2026-01-31T09:00:00.123+01:00'])(
    'accepts the date %s',
    (from) => {
      expect(ok(ListAlertsInputSchema, { from })).toBe(true);
    }
  );
  it.each(['2026-01-31', '2026-01-31T09:00:00', 'yesterday'])('refuses the date %s', (from) => {
    expect(ok(ListAlertsInputSchema, { from })).toBe(false);
  });
  it('says how to write a date', () => {
    expect(messages(ListAlertsInputSchema, { from: 'yesterday', to: 'today' })).toEqual([
      DATE_MESSAGE,
      DATE_MESSAGE,
    ]);
    expect(
      messages(ListThreatsInputSchema, { createdAfter: '2026-01-31', updatedAfter: '2026-01-31' })
    ).toEqual([DATE_MESSAGE, DATE_MESSAGE]);
    expect(
      messages(SearchTelemetryInputSchema, { agentId: AGENT_ID, kind: 'dns', from: '2026-01-31' })
    ).toEqual([DATE_MESSAGE]);
  });

  it.each(['203.0.113.7', '2001:db8::1'])('accepts the address %s', (ipAddress) => {
    expect(ok(SearchEndpointsInputSchema, { ipAddress })).toBe(true);
  });
  it.each(['edr.example.com', '203.0.113.0/24', ''])('refuses the address %j', (ipAddress) => {
    expect(messages(SearchEndpointsInputSchema, { ipAddress })).toEqual([IP_MESSAGE]);
  });

  it.each([[[]], [[0]], [['12']]])('refuses the threat ids %j', (threatIds) => {
    expect(ok(UpdateThreatStatusInputSchema, { threatIds, status: 'closed' })).toBe(false);
  });
  it('refuses more than 1000 threat ids', () => {
    const update = (length: number) =>
      ok(UpdateThreatStatusInputSchema, {
        threatIds: Array.from({ length }, (_, i) => i + 1),
        status: 'closed',
      });
    expect(update(1000)).toBe(true);
    expect(update(1001)).toBe(false);
  });
  it.each([[[]], [[{ type: 'ip', value: 'a' }]], [[{ type: 'filename', value: '' }]]])(
    'refuses the indicators %j',
    (indicators) => {
      expect(ok(SearchForIndicatorInputSchema, { agentId: AGENT_ID, indicators })).toBe(false);
    }
  );
  it('refuses more than 1000 indicators and unknown keys inside one', () => {
    const indicator = { type: 'filename', value: 'a.exe' };
    const search = (indicators: unknown[]) =>
      ok(SearchForIndicatorInputSchema, { agentId: AGENT_ID, indicators });
    expect(search(Array.from({ length: 1000 }, () => indicator))).toBe(true);
    expect(search(Array.from({ length: 1001 }, () => indicator))).toBe(false);
    expect(search([{ ...indicator, path: 'a' }])).toBe(false);
  });

  it.each([
    ['32 characters', 'a'.repeat(32), true],
    ['40 characters', 'A'.repeat(40), true],
    ['64 characters', '0'.repeat(64), true],
    ['a character missing', 'a'.repeat(63), false],
    ['a character too many', 'a'.repeat(33), false],
    ['a letter that is not hexadecimal', `${'a'.repeat(31)}g`, false],
    ['a space after it', `${'a'.repeat(32)} `, false],
  ])('checks a hash with %s', (_, value, accepted) => {
    const expected = accepted ? undefined : [HASH_MESSAGE];
    expect(
      messages(SearchForIndicatorInputSchema, {
        agentId: AGENT_ID,
        indicators: [{ type: 'hash', value }],
      })
    ).toEqual(expected);
    expect(messages(CreateIocInputSchema, { sourceId: '7', type: 'hash', value })).toEqual(
      expected
    );
  });
  it('checks the value of a hash only', () => {
    expect(
      ok(SearchForIndicatorInputSchema, {
        agentId: AGENT_ID,
        indicators: ['filename', 'filepath', 'regex', 'registry'].map((type) => ({
          type,
          value: 'abc',
        })),
      })
    ).toBe(true);
    for (const type of ['ip_both', 'domain_name', 'url']) {
      expect(ok(CreateIocInputSchema, { sourceId: '7', type, value: 'abc' })).toBe(true);
    }
  });

  /** What an agent reads about one input, and the values of the closed list behind it. */
  const readInput = (schema: z.ZodType, name: string) => {
    interface Property {
      description?: string;
      enum?: string[];
      items?: Property;
      properties?: Record<string, Property>;
    }
    const { properties } = z.toJSONSchema(schema, { io: 'input' }) as Property;
    const input = properties?.[name];
    const item = input?.items ?? input;
    return {
      description: input?.description,
      values: item?.enum ?? item?.properties?.type.enum ?? [],
    };
  };
  // Agent Builder shows an agent the description of each top-level input, not the values it accepts.
  it.each([
    ['statuses', ListAlertsInputSchema, 5],
    ['severities', ListAlertsInputSchema, 4],
    ['statuses', ListThreatsInputSchema, 4],
    ['severities', ListThreatsInputSchema, 4],
    ['status', UpdateThreatStatusInputSchema, 4],
    ['kind', SearchTelemetryInputSchema, 7],
    ['indicators', SearchForIndicatorInputSchema, 5],
  ])('names every value of %s in its description', (name, schema, count) => {
    const { description, values } = readInput(schema, name);
    expect(values).toHaveLength(count);
    expect(values.filter((value) => !description?.match(new RegExp(`\\b${value}\\b`)))).toEqual([]);
  });

  it('keeps the alert-only status away from threats', () => {
    expect(ok(ListAlertsInputSchema, { statuses: ['probable_false_positive'] })).toBe(true);
    expect(ok(ListThreatsInputSchema, { statuses: ['probable_false_positive'] })).toBe(false);
    expect(
      ok(UpdateThreatStatusInputSchema, { threatIds: [12], status: 'probable_false_positive' })
    ).toBe(false);
  });
  it.each([
    ['hibou', true],
    ['sigma,yara', false],
  ])('checks the alert type %s', (type, accepted) => {
    expect(ok(ListAlertsInputSchema, { types: [type] })).toBe(accepted);
  });
  it('says which characters an alert type may have', () => {
    expect(messages(ListAlertsInputSchema, { types: ['sigma,yara'] })).toEqual([TYPE_MESSAGE]);
  });

  it.each([
    ['an empty host name', SearchEndpointsInputSchema, { hostname: '' }],
    ['a host name too long', SearchEndpointsInputSchema, { hostname: 'x'.repeat(256) }],
    ['the threat id 0', SearchEndpointsInputSchema, { threatId: 0 }],
    ['an unknown severity', ListAlertsInputSchema, { severities: ['info'] }],
    ['no status', ListAlertsInputSchema, { statuses: [] }],
    ['no alert type', ListAlertsInputSchema, { types: [] }],
    ['an empty comment', AddThreatCommentInputSchema, { threatId: 12, comment: '' }],
    [
      'a comment too long',
      AddThreatCommentInputSchema,
      { threatId: 12, comment: 'x'.repeat(5001) },
    ],
    ['a comment without a threat', AddThreatCommentInputSchema, { comment: 'seen' }],
    ['an unknown telemetry kind', SearchTelemetryInputSchema, { agentId: AGENT_ID, kind: 'files' }],
    ['an empty path', DownloadFileInputSchema, { agentId: AGENT_ID, path: '' }],
    ['a path too long', DownloadFileInputSchema, { agentId: AGENT_ID, path: 'x'.repeat(4097) }],
    ['an unknown job kind', GetJobInputSchema, { jobId: '7', kind: 'telemetry' }],
    ['an empty source search', ListIocSourcesInputSchema, { search: '' }],
    ['an unknown indicator type', CreateIocInputSchema, { sourceId: '7', type: 'ip', value: 'a' }],
    [
      'an indicator value too long',
      CreateIocInputSchema,
      { sourceId: '7', type: 'url', value: 'x'.repeat(2049) },
    ],
    [
      'an indicator description too long',
      CreateIocInputSchema,
      { sourceId: '7', type: 'url', value: 'a', description: 'x'.repeat(1001) },
    ],
    [
      'more than 20 alert types',
      ListAlertsInputSchema,
      { types: Array.from({ length: 21 }, () => 'sigma') },
    ],
    ['an alert type too long', ListAlertsInputSchema, { types: ['x'.repeat(51)] }],
    [
      'a searched value too long',
      SearchForIndicatorInputSchema,
      { agentId: AGENT_ID, indicators: [{ type: 'regex', value: 'x'.repeat(2049) }] },
    ],
    ['an empty indicator value', CreateIocInputSchema, { sourceId: '7', type: 'url', value: '' }],
    ['an endpoint without an id', AgentInputSchema, {}],
    ['a group without an id', GroupInputSchema, {}],
    ['a status change without threats', UpdateThreatStatusInputSchema, { status: 'closed' }],
    ['a status change without a status', UpdateThreatStatusInputSchema, { threatIds: [12] }],
    ['a threat without a comment', AddThreatCommentInputSchema, { threatId: 12 }],
    ['telemetry without an endpoint', SearchTelemetryInputSchema, { kind: 'dns' }],
    ['telemetry without a kind', SearchTelemetryInputSchema, { agentId: AGENT_ID }],
    ['a process list without an endpoint', ListProcessesInputSchema, {}],
    ['a download without a path', DownloadFileInputSchema, { agentId: AGENT_ID }],
    ['a search without indicators', SearchForIndicatorInputSchema, { agentId: AGENT_ID }],
    ['a job without a kind', GetJobInputSchema, { jobId: '7' }],
    ['job results without a job id', GetJobResultsInputSchema, { kind: 'file' }],
    ['an indicator without a source', CreateIocInputSchema, { type: 'url', value: 'a' }],
  ])('refuses %s', (_, schema, value) => {
    expect(ok(schema, value)).toBe(false);
  });

  it('refuses unknown keys', () => {
    expect(ok(ListAlertsInputSchema, { agentId: AGENT_ID })).toBe(false);
  });
  it('does not fall back on a default when an option that changes records is misspelled', () => {
    expect(
      ok(UpdateThreatStatusInputSchema, { threatIds: [12], status: 'closed', updateAlert: true })
    ).toBe(false);
    expect(
      ok(CreateIocInputSchema, { sourceId: '7', type: 'url', value: 'a', detection: false })
    ).toBe(false);
    expect(ok(GroupInputSchema, { groupId: GROUP_ID, agentId: AGENT_ID })).toBe(false);
  });

  it.each(['\n', '   '])('refuses the blank text %j', (blank) => {
    const optional = ['Give some text, or leave this field out.'];
    const required = ['Give some text.'];
    expect(messages(SearchEndpointsInputSchema, { hostname: blank })).toEqual(optional);
    expect(messages(ListIocSourcesInputSchema, { search: blank })).toEqual(optional);
    expect(messages(AddThreatCommentInputSchema, { threatId: 12, comment: blank })).toEqual(
      required
    );
    expect(messages(DownloadFileInputSchema, { agentId: AGENT_ID, path: blank })).toEqual(required);
    expect(
      messages(SearchForIndicatorInputSchema, {
        agentId: AGENT_ID,
        indicators: [{ type: 'regex', value: blank }],
      })
    ).toEqual(required);
    expect(messages(CreateIocInputSchema, { sourceId: '7', type: 'url', value: blank })).toEqual(
      required
    );
  });
});
