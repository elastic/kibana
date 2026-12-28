/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import {
  DEVICE_UUID,
  EXPIRE_TIME,
  GROUP_UUID,
  INCIDENT_UUID,
  RESPONSE_ID,
  SHA1,
  SHA256,
  TASK_UUID,
} from './test_helpers';
import {
  BlockHashInputSchema,
  DeviceTaskInputSchema,
  IsolateDevicesInputSchema,
  ListIncidentIndicatorsInputSchema,
  ListIncidentsInputSchema,
  ListTaskRunsInputSchema,
  PageInputSchema,
  SearchDevicesInputSchema,
} from './types';

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);

const deviceUuids = [DEVICE_UUID];

describe('ESET PROTECT input schemas', () => {
  it.each([
    ['searchDevices', SearchDevicesInputSchema, {}],
    ['listDeviceGroups and listBlockedHashes', PageInputSchema, {}],
    ['listTaskRuns', ListTaskRunsInputSchema, { taskUuid: TASK_UUID }],
    ['listIncidents', ListIncidentsInputSchema, {}],
    ['listIncidentIndicators', ListIncidentIndicatorsInputSchema, { incidentUuid: INCIDENT_UUID }],
  ])('limits the page of %s', (_, schema, input) => {
    expect(schema.parse(input)).toEqual({ ...input, pageSize: 20 });
    expect(ok(schema, { ...input, pageSize: 1000, pageToken: 'a'.repeat(128) })).toBe(true);
    expect(ok(schema, { ...input, pageSize: 1001 })).toBe(false);
    expect(ok(schema, { ...input, pageSize: 0 })).toBe(false);
    expect(ok(schema, { ...input, pageToken: 'a'.repeat(129) })).toBe(false);
    // ESET answers an empty token with the first page.
    expect(ok(schema, { ...input, pageToken: '' })).toBe(false);
  });

  // ESET reads an empty filter as no filter, and would return every device.
  it.each(['displayNames', 'systemHostnames', 'primaryLocalIpAddresses'])(
    'refuses an empty %s filter',
    (name) => {
      const search = (values: string[]) => ok(SearchDevicesInputSchema, { [name]: values });
      expect([search(['a'.repeat(255)]), search(Array(50).fill('a'))]).toEqual([true, true]);
      expect([search([]), search(['']), search(['desktop-1', ' '])]).toEqual([false, false, false]);
      expect([search(['a'.repeat(256)]), search(Array(51).fill('a'))]).toEqual([false, false]);
    }
  );

  // A YAML block ends with a line break, and ESET compares the whole value.
  it('removes the spaces and line breaks around a text', () => {
    expect(
      SearchDevicesInputSchema.parse({
        displayNames: ['desktop-1\n'],
        systemHostnames: [' DESKTOP-1'],
        primaryLocalIpAddresses: ['192.0.2.10 '],
        pageToken: 'next\n',
      })
    ).toEqual({
      displayNames: ['desktop-1'],
      systemHostnames: ['DESKTOP-1'],
      primaryLocalIpAddresses: ['192.0.2.10'],
      pageToken: 'next',
      pageSize: 20,
    });
    expect(ListIncidentsInputSchema.parse({ orderBy: 'create_time desc\n' }).orderBy).toBe(
      'create_time desc'
    );
  });

  it.each(['filter', 'orderBy'])('limits %s of listIncidents', (name) => {
    const list = (value: string) => ok(ListIncidentsInputSchema, { [name]: value });
    expect([list('a'.repeat(100)), list('a'.repeat(101)), list(''), list('\n')]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('says how to write an identifier and a date', () => {
    expect(messages(ListTaskRunsInputSchema, { taskUuid: 'my task' })).toEqual([
      'Use a UUID, for example 123e4567-e89b-12d3-a456-426614174000.',
    ]);
    expect(
      messages(IsolateDevicesInputSchema, { deviceUuids, expireTime: '2026-12-28T12:00' })
    ).toEqual([
      'Use an ISO 8601 date and time with a time zone, for example 2026-01-31T09:00:00Z.',
    ]);
  });

  describe('tasks', () => {
    it('asks for the end of validity of an isolation only', () => {
      expect(ok(IsolateDevicesInputSchema, { deviceUuids })).toBe(false);
      expect(IsolateDevicesInputSchema.parse({ deviceUuids, expireTime: EXPIRE_TIME })).toEqual({
        deviceUuids,
        expireTime: EXPIRE_TIME,
        description: '',
      });
      expect(DeviceTaskInputSchema.parse({ deviceUuids })).toEqual({
        deviceUuids,
        description: '',
      });
    });

    it('limits the devices and the description', () => {
      const create = (input: object) => ok(DeviceTaskInputSchema, { deviceUuids, ...input });
      expect(create({ deviceUuids: Array(100).fill(DEVICE_UUID) })).toBe(true);
      expect(create({ deviceUuids: Array(101).fill(DEVICE_UUID) })).toBe(false);
      expect(create({ deviceUuids: [] })).toBe(false);
      expect(create({ deviceUuids: ['desktop-1'] })).toBe(false);
      expect(create({ description: 'a'.repeat(1000) })).toBe(true);
      expect(create({ description: 'a'.repeat(1001) })).toBe(false);
    });

    // An empty response ID would send the request again and create a second task.
    it('refuses an empty response ID', () => {
      const create = (responseId: string) => ok(DeviceTaskInputSchema, { deviceUuids, responseId });
      expect([create(RESPONSE_ID), create('')]).toEqual([true, false]);
    });
  });

  describe('blockHash', () => {
    const block = (input: object) => messages(BlockHashInputSchema, input);

    it.each([SHA1, SHA256, SHA1.toUpperCase()])('accepts the hash %s', (hash) => {
      expect(block({ hash, deviceUuid: DEVICE_UUID })).toBeUndefined();
      expect(block({ hash, deviceGroupUuid: GROUP_UUID })).toBeUndefined();
    });

    it.each(['d41d8cd98f00b204e9800998ecf8427e', SHA1.slice(1), `${SHA1}0`, `${SHA256}0`, ''])(
      'refuses the hash %j',
      (hash) => {
        expect(block({ hash, deviceUuid: DEVICE_UUID })).toContain(
          'Use a SHA-1 (40 characters) or SHA-256 (64 characters) hash in hexadecimal.'
        );
      }
    );

    it.each([{}, { deviceUuid: DEVICE_UUID, deviceGroupUuid: GROUP_UUID }])(
      'asks for one scope instead of %j',
      (scope) => {
        expect(block({ hash: SHA1, ...scope })).toEqual([
          'Give exactly one of deviceUuid and deviceGroupUuid.',
        ]);
      }
    );
  });

  // Agent Builder shows an agent the description of each input, not the values it accepts.
  it('lists the values of functionalityStatus in its description', () => {
    const { properties } = z.toJSONSchema(SearchDevicesInputSchema, { io: 'input' }) as {
      properties: Record<string, { description: string; enum?: string[] }>;
    };
    const { description, enum: values = [] } = properties.functionalityStatus;
    expect(values).toHaveLength(3);
    expect(values.filter((value) => !description.includes(value))).toEqual([]);
  });
});
