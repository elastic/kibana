/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import {
  AcknowledgeInputSchema,
  AddCommentInputSchema,
  CancelDowntimeInputSchema,
  CentreonConfigSchema,
  GetTimelineInputSchema,
  ListDowntimesInputSchema,
  ListHostGroupsInputSchema,
  ListResourcesInputSchema,
  PageInputSchema,
  ScheduleDowntimeInputSchema,
  SubmitResultInputSchema,
  TargetInputSchema,
} from './types';

/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);
const ok = (schema: z.ZodType, value: unknown) => messages(schema, value) === undefined;

const URL_MESSAGE =
  'Enter the https address of Centreon, without credentials, a query string, or a fragment.';
const SEARCH_MESSAGE = 'Must contain more than spaces or line breaks.';
const TEXT_MESSAGE = 'Must contain more than spaces, line breaks, or emojis.';
const DATE_MESSAGE =
  'Use an ISO 8601 date and time with a time zone and without milliseconds, for example 2027-01-15T22:00:00Z.';
const LINE_MESSAGE = 'Must be a single line.';
const SERVICES_MESSAGE = 'Use withServices only when serviceId is null.';
const STATUS_MESSAGE =
  'Use UP or DOWN for a host, and OK, WARNING, CRITICAL, or UNKNOWN for a service.';

// A character above U+FFFF, which Centreon doesn't store.
const EMOJI = '\u{1F6A8}';

const host = { hostId: 3, serviceId: null };
const service = { hostId: 3, serviceId: 5 };
const comment = 'Handled by the on-call team';
const downtime = {
  ...host,
  startTime: '2027-01-15T22:00:00Z',
  endTime: '2027-01-15T23:00:00Z',
  comment,
};
const result = { ...service, status: 'CRITICAL', output: '14 failed logins in 5 minutes' };

describe('Centreon input schemas', () => {
  describe('CentreonConfigSchema', () => {
    it.each([
      'https://centreon.example.com/centreon',
      'https://centreon.example.com:8443/centreon/',
      'https://acme.eu.centreon.cloud/acme',
      'https://centreon.example.com',
    ])('accepts %s', (url) => {
      expect(ok(CentreonConfigSchema, { url })).toBe(true);
    });
    it.each([
      'http://centreon.example.com/centreon',
      'https:centreon.example.com',
      'https://centreon.example.com/centreon/main.php?p=60101',
      'https://centreon.example.com/centreon?',
      'https://centreon.example.com/centreon#',
      'https://user:password@centreon.example.com/centreon',
      'https://user@centreon.example.com/centreon',
    ])('refuses %s', (url) => {
      expect(messages(CentreonConfigSchema, { url })).toEqual([URL_MESSAGE]);
    });
    it('refuses an unknown setting', () => {
      expect(ok(CentreonConfigSchema, { url: 'https://centreon.example.com', token: 'x' })).toBe(
        false
      );
    });
  });

  describe('the host or the service of an action', () => {
    const targeted: Array<[string, z.ZodType, Record<string, unknown>]> = [
      ['getResource', TargetInputSchema, {}],
      ['getTimeline', GetTimelineInputSchema, {}],
      ['acknowledge', AcknowledgeInputSchema, { comment }],
      ['scheduleDowntime', ScheduleDowntimeInputSchema, downtime],
      ['addComment', AddCommentInputSchema, { comment }],
      ['submitResult', SubmitResultInputSchema, { status: 'UP', output: 'Host is up' }],
    ];
    it.each(targeted)('%s needs serviceId, and null names the host', (_name, schema, input) => {
      expect(ok(schema, { ...input, hostId: 3, serviceId: null })).toBe(true);
      // An empty template value must not turn an action on a service into one on its host.
      expect(ok(schema, { ...input, hostId: 3, serviceId: undefined })).toBe(false);
      expect(ok(schema, { ...input, hostId: 3, serviceId: '' })).toBe(false);
    });
    it.each(targeted)('%s refuses an ID that is not a positive integer', (_name, schema, input) => {
      for (const id of [0, -1, 1.5, 2_147_483_648, '3', undefined]) {
        expect(ok(schema, { ...input, hostId: id, serviceId: null })).toBe(false);
        expect(ok(schema, { ...input, hostId: 3, serviceId: id })).toBe(false);
      }
    });
    it('takes a service', () => {
      expect(TargetInputSchema.parse(service)).toEqual(service);
    });
  });

  it('refuses an input that the action does not have', () => {
    // A misspelled filter would otherwise return every host and service.
    expect(ok(ListResourcesInputSchema, { hostname: 'web01' })).toBe(false);
    expect(ok(TargetInputSchema, { ...host, forced: true })).toBe(false);
    expect(ok(AcknowledgeInputSchema, { ...host, comment, persistent: false })).toBe(false);
    expect(ok(CancelDowntimeInputSchema, { downtimeId: 1, hostId: 3 })).toBe(false);
  });

  it('returns 20 results from the first page by default, and 100 at most', () => {
    for (const schema of [
      ListResourcesInputSchema,
      ListDowntimesInputSchema,
      ListHostGroupsInputSchema,
      PageInputSchema,
    ]) {
      expect(schema.parse({})).toMatchObject({ limit: 20, page: 1 });
      expect(ok(schema, { limit: 100, page: 10_000 })).toBe(true);
      expect(ok(schema, { limit: 101 })).toBe(false);
      expect(ok(schema, { limit: 0 })).toBe(false);
      expect(ok(schema, { page: 10_001 })).toBe(false);
      expect(ok(schema, { page: 0 })).toBe(false);
    }
  });

  describe('search texts', () => {
    const searches: Array<[string, z.ZodType]> = [
      ['hostName', ListResourcesInputSchema],
      ['hostNameContains', ListResourcesInputSchema],
      ['hostAddress', ListResourcesInputSchema],
      ['serviceName', ListResourcesInputSchema],
      ['nameContains', ListHostGroupsInputSchema],
    ];
    it.each(searches)('%s is trimmed, never empty, and at most 255 characters', (field, schema) => {
      expect(schema.parse({ [field]: ' web01\n' })).toMatchObject({ [field]: 'web01' });
      expect(messages(schema, { [field]: ' \n' })).toEqual([SEARCH_MESSAGE]);
      expect(ok(schema, { [field]: 'a'.repeat(255) })).toBe(true);
      expect(ok(schema, { [field]: 'a'.repeat(256) })).toBe(false);
    });
    it.each(searches)('%s keeps an emoji, so that it never names another host', (field, schema) => {
      const name = `web01 ${EMOJI}`;
      expect(schema.parse({ [field]: name })).toMatchObject({ [field]: name });
    });
    it('limits the names of host groups in the same way', () => {
      const names = (count: number) =>
        Array.from({ length: count }, (_, index) => `Group ${index}`);
      expect(ListResourcesInputSchema.parse({ hostGroupNames: ['Web servers\n'] })).toMatchObject({
        hostGroupNames: ['Web servers'],
      });
      expect(ok(ListResourcesInputSchema, { hostGroupNames: names(20) })).toBe(true);
      expect(ok(ListResourcesInputSchema, { hostGroupNames: names(21) })).toBe(false);
      expect(ok(ListResourcesInputSchema, { hostGroupNames: ['a'.repeat(256)] })).toBe(false);
    });
  });

  // Centreon reads an empty list as no filter, and returns every host and service.
  it.each(['types', 'states', 'statuses', 'hostGroupNames'])(
    'refuses an empty list in %s',
    (field) => {
      expect(ok(ListResourcesInputSchema, { [field]: [] })).toBe(false);
    }
  );

  it.each([
    [ListResourcesInputSchema, { types: ['hosts'] }],
    [ListResourcesInputSchema, { states: ['problems'] }],
    [ListResourcesInputSchema, { statuses: ['critical'] }],
    [GetTimelineInputSchema, { ...host, type: 'comments' }],
  ])('refuses a value that Centreon does not have: %#', (schema, input) => {
    expect(ok(schema, input)).toBe(false);
  });

  describe('texts written in Centreon', () => {
    const written: Array<[string, z.ZodType, Record<string, unknown>, string, number]> = [
      ['acknowledge', AcknowledgeInputSchema, host, 'comment', 255],
      ['scheduleDowntime', ScheduleDowntimeInputSchema, downtime, 'comment', 4000],
      ['addComment', AddCommentInputSchema, host, 'comment', 4000],
      ['submitResult', SubmitResultInputSchema, result, 'output', 4000],
      ['submitResult', SubmitResultInputSchema, result, 'performanceData', 2000],
    ];
    it.each(written)('%s trims its text and removes emojis', (_name, schema, input, field) => {
      expect(schema.parse({ ...input, [field]: `${EMOJI} Élevé: ${EMOJI}5 €\n` })).toMatchObject({
        [field]: 'Élevé: 5 €',
      });
    });
    it.each(written)('%s refuses a text without content', (_name, schema, input, field) => {
      for (const value of ['', ' \n', `${EMOJI}${EMOJI}`]) {
        expect(messages(schema, { ...input, [field]: value })).toEqual([TEXT_MESSAGE]);
      }
    });
    it.each(written)('%s limits its text', (_name, schema, input, field, max) => {
      expect(ok(schema, { ...input, [field]: 'a'.repeat(max) })).toBe(true);
      expect(ok(schema, { ...input, [field]: `${'a'.repeat(max)}${EMOJI}\n` })).toBe(true);
      expect(ok(schema, { ...input, [field]: 'a'.repeat(max + 1) })).toBe(false);
    });
    it('keeps the line breaks inside a comment', () => {
      expect(AddCommentInputSchema.parse({ ...host, comment: 'First\nSecond' }).comment).toBe(
        'First\nSecond'
      );
    });
    it.each(['output', 'performanceData'])('refuses a second line in %s', (field) => {
      for (const value of ['First\nSecond', 'First\r\nSecond', 'First\rSecond']) {
        expect(messages(SubmitResultInputSchema, { ...result, [field]: value })).toEqual([
          LINE_MESSAGE,
        ]);
      }
    });
  });

  describe('options of a change', () => {
    it('keeps an acknowledgement until recovery, for one resource, without a notification', () => {
      expect(AcknowledgeInputSchema.parse({ ...host, comment })).toEqual({
        ...host,
        comment,
        sticky: true,
        notifyContacts: false,
        withServices: false,
      });
      expect(ScheduleDowntimeInputSchema.parse(downtime)).toEqual({
        ...downtime,
        withServices: false,
      });
    });
    it.each([
      ['acknowledge', AcknowledgeInputSchema, { comment }],
      ['scheduleDowntime', ScheduleDowntimeInputSchema, downtime],
    ])('%s takes withServices for a host only', (_name, schema, input) => {
      expect(ok(schema, { ...input, ...host, withServices: true })).toBe(true);
      expect(ok(schema, { ...input, ...service, withServices: false })).toBe(true);
      expect(messages(schema, { ...input, ...service, withServices: true })).toEqual([
        SERVICES_MESSAGE,
      ]);
    });
  });

  describe('dates of a downtime', () => {
    it.each(['2027-01-15T22:30:00Z', '2027-01-15T22:30:00+00:00', '2027-01-16T00:30:00+02:00'])(
      'accepts %s',
      (endTime) => {
        expect(ok(ScheduleDowntimeInputSchema, { ...downtime, endTime })).toBe(true);
      }
    );
    // Centreon refuses all of them.
    it.each([
      '2027-01-15T22:30:00.000Z',
      '2027-01-15T22:30:00',
      '2027-01-15T22:30Z',
      '2027-01-15',
      'tomorrow',
    ])('refuses %s', (date) => {
      for (const field of ['startTime', 'endTime']) {
        expect(messages(ScheduleDowntimeInputSchema, { ...downtime, [field]: date })).toContain(
          DATE_MESSAGE
        );
      }
    });
    // Centreon ignores such a downtime without an error.
    it.each(['2027-01-15T22:00:00Z', '2027-01-15T21:59:59Z', '2027-01-15T23:00:00+02:00'])(
      'refuses the end %s, which is not after the start',
      (endTime) => {
        expect(messages(ScheduleDowntimeInputSchema, { ...downtime, endTime })).toEqual([
          'endTime must be after startTime.',
        ]);
      }
    );
    // Kibana validates a workflow before it replaces the templates, and only ignores the errors of
    // the inputs that hold one.
    it.each([
      [{ startTime: '{{ inputs.start }}' }, [DATE_MESSAGE]],
      [{ endTime: '{{ inputs.end }}' }, [DATE_MESSAGE]],
      [
        { startTime: '{{ inputs.start }}', endTime: '{{ inputs.end }}' },
        [DATE_MESSAGE, DATE_MESSAGE],
      ],
    ])('does not compare the dates when a template gives them: %j', (dates, expected) => {
      expect(messages(ScheduleDowntimeInputSchema, { ...downtime, ...dates })).toEqual(expected);
    });
  });

  describe('status of a submitted result', () => {
    it.each([
      [host, ['UP', 'DOWN'], ['OK', 'WARNING', 'CRITICAL', 'UNKNOWN']],
      [service, ['OK', 'WARNING', 'CRITICAL', 'UNKNOWN'], ['UP', 'DOWN']],
    ])('for %j', (target, accepted, refused) => {
      for (const status of accepted) {
        expect(ok(SubmitResultInputSchema, { ...result, ...target, status })).toBe(true);
      }
      for (const status of refused) {
        expect(messages(SubmitResultInputSchema, { ...result, ...target, status })).toEqual([
          STATUS_MESSAGE,
        ]);
      }
    });
    it('does not offer UNREACHABLE, which Centreon shows as DOWN', () => {
      expect(ok(SubmitResultInputSchema, { ...result, ...host, status: 'UNREACHABLE' })).toBe(
        false
      );
    });
  });
});
