/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import type { CheckPrivilegesPayload } from '@kbn/security-plugin/server';
import {
  getLatestEntityIndexPattern,
  getLegacySecurityLatestEntityIndexPattern,
} from '@kbn/entity-store/common';
import {
  getLatestEntitiesIndexName,
  getLegacySecurityLatestEntitiesIndexName,
} from '@kbn/entity-store/common/domain/entity_index';
import {
  checkEntityStoreIndexPrivileges,
  resolveLatestEntitiesIndexName,
} from '@kbn/entity-store/server';
import { getConfiguration } from './configuration/saved_object_configuration';
import { getRiskInputsIndex } from './get_risk_inputs_index';
import { checkEntityRiskScoreCalculationPrivileges } from './check_entity_risk_score_calculation_privileges';

jest.mock('@kbn/entity-store/server', () => ({
  checkEntityStoreIndexPrivileges: jest.fn(),
  resolveLatestEntitiesIndexName: jest.fn(),
}));
jest.mock('./configuration/saved_object_configuration');
jest.mock('./get_risk_inputs_index');

const esClient = elasticsearchClientMock.createInternalClient();

const ALERTS_INDEX = '.alerts-security.alerts-default';
const ENTITY_STORE_LATEST = getLatestEntityIndexPattern('default');
const ENTITY_STORE_LATEST_LEGACY = getLegacySecurityLatestEntityIndexPattern('default');
// The two above are PATTERNS (used to say which index exists). resolveLatestEntitiesIndexName
// returns that index's CONCRETE name, and the privilege check is keyed by what it requests —
// the concrete name. Grants must be keyed the same way or the lookup never matches.
const LATEST_CONCRETE = getLatestEntitiesIndexName('default');
const LEGACY_CONCRETE = getLegacySecurityLatestEntitiesIndexName('default');

type Granted = Record<string, string[]>;

const fullGrants: Granted = {
  [ALERTS_INDEX]: ['read', 'view_index_metadata'],
  'risk-score.risk-score-*': ['read', 'write'],
  [LATEST_CONCRETE]: ['view_index_metadata'],
};

// Answers the check from the grants, so dropping a requested index or privilege changes the result.
const buildSecurity = (granted: Granted) => {
  const security = securityMock.createStart();
  security.authz.checkPrivilegesDynamicallyWithRequest = jest.fn().mockReturnValue(
    jest.fn(async (payload: CheckPrivilegesPayload) => {
      const index = Object.fromEntries(
        Object.entries(payload.elasticsearch?.index ?? {}).map(([name, privileges]) => [
          name,
          privileges.map((privilege) => ({
            privilege,
            authorized: granted[name]?.includes(privilege) ?? false,
          })),
        ])
      );
      return {
        hasAllRequested: Object.values(index).every((privileges) =>
          privileges.every(({ authorized }) => authorized)
        ),
        privileges: { elasticsearch: { cluster: [], index }, kibana: [] },
      };
    })
  );
  return security;
};

// Which latest index physically exists, i.e. the one the calculation will target. The check must
// agree with this selector: it is how the entity store itself picks where to write.
const mockLatestIndexExists = (pattern: string) =>
  (resolveLatestEntitiesIndexName as jest.Mock).mockResolvedValue(
    pattern === ENTITY_STORE_LATEST_LEGACY ? LEGACY_CONCRETE : LATEST_CONCRETE
  );

// Like the real helper, returns the privileges of the latest index name that read/write passed on.
const mockEntityStoreAccess = (latestName: string, perms = { read: true, write: true }) =>
  (checkEntityStoreIndexPrivileges as jest.Mock).mockResolvedValue({
    has_read_permissions: perms.read,
    has_write_permissions: perms.write,
    privileges: {
      elasticsearch: { index: { [latestName]: { read: perms.read, write: perms.write } } },
    },
  });

describe('checkEntityRiskScoreCalculationPrivileges', () => {
  const request = httpServerMock.createKibanaRequest();
  const soClient = savedObjectsClientMock.create();
  const logger = loggerMock.create();

  const run = (granted: Granted) =>
    checkEntityRiskScoreCalculationPrivileges({
      request,
      security: buildSecurity(granted),
      namespace: 'default',
      soClient,
      esClient,
      logger,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    (getConfiguration as jest.Mock).mockResolvedValue({ dataViewId: 'data-view-id' });
    (getRiskInputsIndex as jest.Mock).mockResolvedValue({ index: ALERTS_INDEX });
    mockEntityStoreAccess(ENTITY_STORE_LATEST);
    mockLatestIndexExists(ENTITY_STORE_LATEST);
  });

  it('is true when every required privilege is granted', async () => {
    expect(await run(fullGrants)).toBe(true);
  });

  it('is false when view_index_metadata is missing on the alerts index', async () => {
    expect(await run({ ...fullGrants, [ALERTS_INDEX]: ['read'] })).toBe(false);
  });

  it('is false when read is missing on the alerts index', async () => {
    expect(await run({ ...fullGrants, [ALERTS_INDEX]: ['view_index_metadata'] })).toBe(false);
  });

  it('is false when write is missing on the risk score index', async () => {
    expect(await run({ ...fullGrants, 'risk-score.risk-score-*': ['read'] })).toBe(false);
  });

  it.each([
    ['read', { read: false, write: true }],
    ['write', { read: true, write: false }],
  ])('is false when the entity store %s access is missing', async (_, perms) => {
    mockEntityStoreAccess(ENTITY_STORE_LATEST, perms);

    expect(await run(fullGrants)).toBe(false);
  });

  it('is false when view_index_metadata is missing on the entity store latest index', async () => {
    expect(await run({ ...fullGrants, [LATEST_CONCRETE]: [] })).toBe(false);
  });

  it('accepts view_index_metadata granted on the legacy Security-scoped latest index name when that is the index that exists', async () => {
    mockEntityStoreAccess(ENTITY_STORE_LATEST_LEGACY);
    mockLatestIndexExists(ENTITY_STORE_LATEST_LEGACY);

    expect(
      await run({
        ...fullGrants,
        [LATEST_CONCRETE]: [],
        [LEGACY_CONCRETE]: ['view_index_metadata'],
      })
    ).toBe(true);
  });

  // The check must require view_index_metadata on the index the calculation will TARGET (the one
  // that physically exists), not merely on the name read/write passed on. The two can differ, and
  // a check keyed on the wrong one passes a user who then fails the existence check deeper in.
  it('is true when the calculation targets the legacy index (it exists) and view_index_metadata is on legacy, even though read/write passed on neutral', async () => {
    mockEntityStoreAccess(ENTITY_STORE_LATEST);
    mockLatestIndexExists(ENTITY_STORE_LATEST_LEGACY);

    expect(
      await run({
        ...fullGrants,
        [LATEST_CONCRETE]: [],
        [LEGACY_CONCRETE]: ['view_index_metadata'],
      })
    ).toBe(true);
  });

  it('is false when the calculation targets the legacy index (it exists) but view_index_metadata is only on neutral, even though read/write passed on neutral', async () => {
    mockEntityStoreAccess(ENTITY_STORE_LATEST);
    mockLatestIndexExists(ENTITY_STORE_LATEST_LEGACY);

    expect(await run(fullGrants)).toBe(false);
  });

  it('is false when the calculation targets the neutral index (it exists) but view_index_metadata is only on legacy, even though read/write passed on legacy', async () => {
    mockEntityStoreAccess(ENTITY_STORE_LATEST_LEGACY);
    mockLatestIndexExists(ENTITY_STORE_LATEST);

    expect(
      await run({
        ...fullGrants,
        [LATEST_CONCRETE]: [],
        [LEGACY_CONCRETE]: ['view_index_metadata'],
      })
    ).toBe(false);
  });

  it('rejects when the existence lookup for the targeted index throws', async () => {
    (resolveLatestEntitiesIndexName as jest.Mock).mockRejectedValue(new Error('es down'));

    await expect(run(fullGrants)).rejects.toThrow('es down');
  });

  it('resolves the alerts index from the engine data view', async () => {
    (getRiskInputsIndex as jest.Mock).mockResolvedValue({ index: '.alerts-security.alerts-other' });

    expect(await run({ ...fullGrants, '.alerts-security.alerts-other': ['read'] })).toBe(false);
    expect(getRiskInputsIndex).toHaveBeenCalledWith(
      expect.objectContaining({ dataViewId: 'data-view-id' })
    );
  });

  it('falls back to the default alerts index of the space without an engine configuration', async () => {
    (getConfiguration as jest.Mock).mockResolvedValue(null);

    expect(await run({ ...fullGrants, [ALERTS_INDEX]: ['read'] })).toBe(false);
    expect(getRiskInputsIndex).not.toHaveBeenCalled();
  });

  it('only checks the concrete names of a multi-pattern data view', async () => {
    (getRiskInputsIndex as jest.Mock).mockResolvedValue({
      index: `${ALERTS_INDEX},logs-*,-*elastic-cloud-logs-*`,
    });
    const security = buildSecurity(fullGrants);

    await checkEntityRiskScoreCalculationPrivileges({
      request,
      security,
      namespace: 'default',
      soClient,
      esClient,
      logger,
    });

    const check = (security.authz.checkPrivilegesDynamicallyWithRequest as jest.Mock).mock
      .results[0].value;
    expect(Object.keys(check.mock.calls[0][0].elasticsearch.index).sort()).toEqual(
      [ALERTS_INDEX, 'risk-score.risk-score-*'].sort()
    );
  });
});
