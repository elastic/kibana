/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { DEVICE_ID, INCIDENT_ID, ORGANIZATION_ID } from './test_helpers';
import {
  AddIncidentCommentInputSchema,
  DeviceInputSchema,
  IsolateDeviceInputSchema,
  ListDetectionsInputSchema,
  ListDevicesInputSchema,
  ListIncidentsInputSchema,
  ListIncidentUpdatesInputSchema,
  ListResponseActionsInputSchema,
  TerminateProcessInputSchema,
  UpdateIncidentStatusInputSchema,
} from './types';

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);

describe('WithSecure Elements input schemas', () => {
  it('fills the page sizes', () => {
    expect(ListIncidentsInputSchema.parse({})).toEqual({ limit: 20 });
    expect(ListDetectionsInputSchema.parse({ incidentId: INCIDENT_ID }).limit).toBe(20);
    expect(ListIncidentUpdatesInputSchema.parse({ incidentId: INCIDENT_ID }).limit).toBe(50);
    expect(ListDevicesInputSchema.parse({})).toEqual({ limit: 20 });
    expect(ListResponseActionsInputSchema.parse({ organizationId: ORGANIZATION_ID }).limit).toBe(
      10
    );
  });

  it.each([
    ['listIncidents', ListIncidentsInputSchema, {}, 50],
    ['listDetections', ListDetectionsInputSchema, { incidentId: INCIDENT_ID }, 100],
    ['listIncidentUpdates', ListIncidentUpdatesInputSchema, { incidentId: INCIDENT_ID }, 100],
    ['listDevices', ListDevicesInputSchema, {}, 200],
    [
      'listResponseActions',
      ListResponseActionsInputSchema,
      { organizationId: ORGANIZATION_ID },
      100,
    ],
  ])('limits the page and the anchor of %s', (_, schema, input, max) => {
    expect(ok(schema, { ...input, limit: max, anchor: 'a'.repeat(512) })).toBe(true);
    expect(ok(schema, { ...input, limit: max + 1 })).toBe(false);
    expect(ok(schema, { ...input, limit: 0 })).toBe(false);
    expect(ok(schema, { ...input, anchor: 'a'.repeat(513) })).toBe(false);
    expect(ok(schema, { ...input, anchor: ' ' })).toBe(false);
  });

  it('says how to write an identifier and a date', () => {
    expect(messages(DeviceInputSchema, { deviceId: 'DESKTOP-1' })).toEqual([
      'Use a UUID, for example 2c902c73-e2a6-40fd-9532-257ee102e1c1.',
    ]);
    expect(messages(ListIncidentsInputSchema, { createdAfter: '2026-01-31' })).toEqual([
      'Use an ISO 8601 date and time with a time zone, for example 2026-01-31T09:00:00Z.',
    ]);
  });

  it('refuses a search by creation date and by update date', () => {
    const created = { createdAfter: '2026-01-30T09:00:00Z', createdBefore: '2026-01-31T09:00:00Z' };
    const updated = { updatedAfter: '2026-01-30T09:00:00Z', updatedBefore: '2026-01-31T09:00:00Z' };
    expect(messages(ListIncidentsInputSchema, created)).toBeUndefined();
    expect(messages(ListIncidentsInputSchema, updated)).toBeUndefined();
    for (const input of [
      { createdAfter: created.createdAfter, updatedAfter: updated.updatedAfter },
      { createdBefore: created.createdBefore, updatedBefore: updated.updatedBefore },
      { ...created, ...updated },
    ]) {
      expect(messages(ListIncidentsInputSchema, input)).toEqual([
        'Search by creation date or by update date, not both.',
      ]);
    }
  });

  it.each(['merged', 'autoUnconfirmed', 'autoFalsePositive', 'confirmed'])(
    'reads the resolution %s, but does not set it',
    (resolution) => {
      expect(ok(ListIncidentsInputSchema, { resolution: [resolution] })).toBe(true);
      expect(
        ok(UpdateIncidentStatusInputSchema, {
          incidentId: INCIDENT_ID,
          status: 'closed',
          resolution,
        })
      ).toBe(false);
    }
  );

  it('asks for a resolution to close an incident, and only then', () => {
    const update = (input: object) =>
      messages(UpdateIncidentStatusInputSchema, { incidentId: INCIDENT_ID, ...input });
    expect(update({ status: 'closed', resolution: 'incident' })).toBeUndefined();
    expect(update({ status: 'monitoring' })).toBeUndefined();
    expect(update({ status: 'closed' })).toEqual(['Give a resolution to close the incident.']);
    expect(update({ status: 'new', resolution: 'incident' })).toEqual([
      'Give a resolution only with the status closed.',
    ]);
  });

  // A YAML block ends with a line break, and WithSecure looks for the exact text.
  it('removes the spaces and line breaks around a text', () => {
    expect(
      ListDevicesInputSchema.parse({
        name: 'DESKTOP-1\n',
        serialNumber: ' SN-1 ',
        label: 'office\n',
        publicIpAddress: '192.0.2.10\n',
        anchor: 'next-page-ref\n',
      })
    ).toEqual({
      name: 'DESKTOP-1',
      serialNumber: 'SN-1',
      label: 'office',
      publicIpAddress: '192.0.2.10',
      anchor: 'next-page-ref',
      limit: 20,
    });
    expect(messages(ListDevicesInputSchema, { name: '\n' })).toEqual(['Give some text.']);
  });

  it('limits the texts sent to WithSecure', () => {
    const comment = (length: number) =>
      ok(AddIncidentCommentInputSchema, {
        incidentId: INCIDENT_ID,
        comment: 'a'.repeat(length),
      });
    expect([comment(0), comment(10_000), comment(10_001)]).toEqual([false, true, false]);
    const message = (length: number) =>
      ok(IsolateDeviceInputSchema, { deviceId: DEVICE_ID, message: 'a'.repeat(length) });
    expect([message(0), message(512), message(513)]).toEqual([false, true, false]);
  });

  describe('terminateProcess', () => {
    const terminate = (input: object) =>
      messages(TerminateProcessInputSchema, {
        organizationId: ORGANIZATION_ID,
        deviceId: DEVICE_ID,
        os: 'windows',
        ...input,
      });

    it.each([
      { processPaths: ['C:\\Windows\\Explorer.EXE'] },
      { processIds: [48573, 1343] },
      { processNames: ['notepad', 'calc'], comment: 'a'.repeat(1000) },
      { os: 'linux', processNames: ['wine-app.exe'] },
    ])('accepts %j', (input) => {
      expect(terminate(input)).toBeUndefined();
    });

    // WithSecure documents names without .exe, and its answer does not say if a process matched.
    it.each(['notepad.exe', 'NOTEPAD.EXE', 'notepad.exe\n'])(
      'refuses the Windows process name %j',
      (name) => {
        expect(terminate({ processNames: ['calc', name] })).toEqual([
          'On Windows, leave .exe out of the process name.',
        ]);
      }
    );

    it('removes the line break after a name or a path', () => {
      const input = { organizationId: ORGANIZATION_ID, deviceId: DEVICE_ID, os: 'windows' };
      expect(
        TerminateProcessInputSchema.parse({ ...input, processNames: ['notepad\n'] }).processNames
      ).toEqual(['notepad']);
      expect(
        TerminateProcessInputSchema.parse({ ...input, processPaths: ['C:\\Temp\\a.exe\n'] })
          .processPaths
      ).toEqual(['C:\\Temp\\a.exe']);
    });

    it.each([
      {},
      { processIds: [1], processNames: ['notepad'] },
      { processIds: [1], processNames: ['notepad'], processPaths: ['/usr/bin/firefox'] },
    ])('asks for one list instead of %j', (input) => {
      expect(terminate(input)).toEqual([
        'Give exactly one of processPaths, processIds and processNames.',
      ]);
    });

    it.each([
      { processIds: [] },
      { processIds: [1, 2, 3, 4, 5, 6, 7] },
      { processIds: ['1343'] },
      { processIds: [-1] },
      { processNames: [''] },
      { processNames: ['a'.repeat(256)] },
      { processPaths: ['a'.repeat(4097)] },
      { processIds: [1], processNameRegexes: ['.*'] },
      { processIds: [1], comment: 'a'.repeat(1001) },
    ])('refuses %j', (input) => {
      expect(terminate(input)).toHaveLength(1);
    });
  });

  interface Property {
    description?: string;
    enum?: string[];
    items?: Property;
    properties?: Record<string, Property>;
  }
  // Agent Builder shows an agent the description of each top-level input, not the values it accepts.
  it.each([
    ['listIncidents', ListIncidentsInputSchema, ['status', 'riskLevel', 'resolution', 'order']],
    ['listIncidentUpdates', ListIncidentUpdatesInputSchema, ['type']],
    ['updateIncidentStatus', UpdateIncidentStatusInputSchema, ['status', 'resolution']],
    ['listDevices', ListDevicesInputSchema, ['type', 'state', 'protectionStatusOverview']],
    ['terminateProcess', TerminateProcessInputSchema, ['os']],
    ['listResponseActions', ListResponseActionsInputSchema, ['state', 'result']],
  ])('lists the values of the inputs of %s in the first sentence', (_, schema, names) => {
    const { properties } = z.toJSONSchema(schema, { io: 'input' }) as Property;
    for (const name of names) {
      const input = properties?.[name];
      const values = input?.enum ?? input?.items?.enum ?? [];
      expect(values).not.toEqual([]);
      expect(input?.description).toMatch(new RegExp(`^[^.]+: ${values.join(', ')}\\.`));
    }
  });
});
