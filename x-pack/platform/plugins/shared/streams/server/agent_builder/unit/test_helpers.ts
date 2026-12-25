/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { STREAMS_UNIT_ATTACHMENT_TYPE } from '../../../common/unit_copilot';
import type { StreamsUnitAttachmentData } from '../../../common/unit_copilot';
import { testCatalogue } from '../../lib/unit_copilot/unit_fixtures';
import type { GetScopedClients } from '../../routes/types';
import type { UnitToolDependencies } from './unit_access';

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
    getDestinationFailureCauses: jest.fn().mockResolvedValue({}),
  };
  const searchAsUser = jest.fn();
  const clients = {
    unitSoClient: {},
    encryptedSavedObjectsClient: {},
    canEncrypt: true,
    scopedClusterClient: { asCurrentUser: { search: searchAsUser } },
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
    isDistributorConfigured: true,
    logger: loggingSystemMock.createLogger(),
  } as unknown as UnitToolDependencies;

  return { deps, checkPrivileges, unitStatsClient, searchAsUser };
};

/** What the attachment manager of a conversation with one Streams Map attachment answers. */
export const unitAttachment = (data: StreamsUnitAttachmentData, id = 'streams-unit-default') => ({
  active: [{ id, type: STREAMS_UNIT_ATTACHMENT_TYPE }],
  snapshot: { id, version: 1, type: STREAMS_UNIT_ATTACHMENT_TYPE, data: { version: 1, data } },
});
