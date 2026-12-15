/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ComponentCatalogue, StreamsUnit } from '@kbn/streams-schema';
import { STREAMS_UNIT_ATTACHMENT_TYPE } from '../../../common/unit_copilot';
import type { StreamsUnitAttachmentData } from '../../../common/unit_copilot';
import type { GetScopedClients } from '../../routes/types';
import type { UnitToolDependencies } from './unit_access';

type UnitConfiguration = StreamsUnit.Configuration;

export const testCatalogue: ComponentCatalogue = {
  schema_version: 'v1',
  component_revision: 'test',
  components: [],
  metadata: { schema_version: 'v1', enum_sets: {}, path_sets: {} },
  definitions: [
    {
      kind: 'source',
      type: 'otlp',
      schema_version: 'v1',
      display_name: 'OTLP',
      supported_telemetry: ['logs', 'metrics', 'traces'],
      telemetry_selection: 'configurable',
      fields: [],
    },
  ],
};

export const savedUnit: UnitConfiguration = {
  sources: [{ id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [],
  pipelines: [],
};

export const draftUnit: UnitConfiguration = {
  sources: savedUnit.sources,
  destinations: [
    {
      id: 'es-checkout',
      name: 'Checkout logs',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'index', telemetry: ['logs'], value: 'logs-checkout.otel-default' },
        { name: 'api_key', value: { credential: 'es-checkout-api-key' } },
      ],
    },
  ],
  pipelines: [
    {
      id: 'checkout-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'destinations', value: ['es-checkout'] },
      ],
    },
  ],
};

/** Dependencies of the unit tools, with a caller who holds every privilege unless told otherwise. */
export const createUnitToolDeps = ({
  canvasEnabled = true,
  hasPrivilege = true,
}: { canvasEnabled?: boolean; hasPrivilege?: boolean } = {}) => {
  const checkPrivileges = jest.fn().mockResolvedValue({ hasAllRequested: hasPrivilege });
  const security = {
    authz: {
      actions: { api: { get: (privilege: string) => `api:${privilege}` } },
      checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpace: checkPrivileges }),
    },
  };
  const core = coreMock.createSetup();
  core.getStartServices.mockResolvedValue([coreMock.createStart(), { security }, undefined]);

  const unitStatsClient = {
    getUnitLiveness: jest.fn(),
    getStats: jest.fn(),
    getDestinationCollections: jest.fn(),
  };
  const clients = {
    unitSoClient: {},
    encryptedSavedObjectsClient: {},
    canEncrypt: true,
    scopedClusterClient: {},
    isSecurityEnabled: true,
    uiSettingsClient: { get: jest.fn().mockResolvedValue(canvasEnabled) },
    unitStatsClient,
  };
  const getScopedClients = jest
    .fn()
    .mockResolvedValue(clients) as jest.MockedFunction<GetScopedClients>;

  const deps = {
    core,
    getScopedClients,
    unitConfigHooks: {},
    componentCatalogue: {
      get: jest.fn().mockResolvedValue({ catalogue: testCatalogue, stale: false }),
    },
    logger: loggingSystemMock.createLogger(),
  } as unknown as UnitToolDependencies;

  return { deps, checkPrivileges, unitStatsClient };
};

/** What the attachment manager of a conversation with one Streams Map attachment answers. */
export const unitAttachment = (data: StreamsUnitAttachmentData, id = 'streams-unit-default') => ({
  active: [{ id, type: STREAMS_UNIT_ATTACHMENT_TYPE }],
  snapshot: { id, version: 1, type: STREAMS_UNIT_ATTACHMENT_TYPE, data: { version: 1, data } },
});
