/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import type { ReportingUser } from '../types';
import {
  buildReportOwnedByQuery,
  getReportOwnership,
  logUnresolvedReportOwner,
  resolveReportOwnership,
  toReportOwnerId,
} from './report_ownership';
import { getReportingUserIdentity } from './user_identity';

jest.mock('./user_identity', () => ({ getReportingUserIdentity: jest.fn() }));
const mockGetReportingUserIdentity = getReportingUserIdentity as jest.MockedFunction<
  typeof getReportingUserIdentity
>;

const user = { username: 'rshared' } as ReportingUser;

const legacyClause = {
  bool: {
    filter: [{ term: { created_by: 'rshared' } }],
    must_not: [
      { exists: { field: 'created_by_id' } },
      { exists: { field: 'created_by_api_key_id' } },
    ],
  },
};

describe('toReportOwnerId', () => {
  it('keeps IDs that fit in a dynamically mapped keyword', () => {
    const id = 'r'.repeat(256);
    expect(toReportOwnerId(id)).toBe(id);
  });

  it('hashes longer IDs consistently', () => {
    const id = 'r'.repeat(257);
    expect(toReportOwnerId(id)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(toReportOwnerId(id)).toBe(toReportOwnerId(id));
    expect(toReportOwnerId(id)).not.toBe(toReportOwnerId(`${id}x`));
  });
});

describe('getReportOwnership', () => {
  it('stores the creator IDs and API key ID', () => {
    expect(getReportOwnership({ ids: ['u_1', 'realm:x'], apiKeyId: 'key1' })).toEqual({
      created_by_id: ['u_1', 'realm:x'],
      created_by_api_key_id: 'key1',
    });
  });

  it('stores nothing for an identity without IDs', () => {
    expect(getReportOwnership({ ids: [] })).toEqual({});
  });

  it('stores long IDs in the same form the query uses', () => {
    const longId = 'r'.repeat(300);
    expect(getReportOwnership({ ids: [longId] })).toEqual({
      created_by_id: [toReportOwnerId(longId)],
    });
  });
});

describe('buildReportOwnedByQuery', () => {
  it('matches reports stored with created_by: false when security is disabled', () => {
    expect(buildReportOwnedByQuery(undefined, { ids: [] })).toEqual({
      term: { created_by: false },
    });
  });

  it('matches a person on their IDs under either mapping, or on username for legacy reports', () => {
    const ids = ['u_profile_0', 'realm:["file","default_file","rshared"]'];
    expect(buildReportOwnedByQuery(user, { ids, username: 'rshared' })).toEqual({
      bool: {
        should: [
          { terms: { created_by_id: ids } },
          { terms: { 'created_by_id.keyword': ids } },
          legacyClause,
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('matches an API key only on reports it created, or on username for legacy reports', () => {
    expect(
      buildReportOwnedByQuery(user, { ids: ['u_profile_0'], apiKeyId: 'key1', username: 'rshared' })
    ).toEqual({
      bool: {
        should: [
          { terms: { created_by_api_key_id: ['key1'] } },
          { terms: { 'created_by_api_key_id.keyword': ['key1'] } },
          legacyClause,
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('only matches legacy reports for a user without IDs', () => {
    expect(buildReportOwnedByQuery(user, { ids: [], username: 'rshared' })).toEqual({
      bool: { should: [legacyClause], minimum_should_match: 1 },
    });
  });

  it('matches nothing for an identity without IDs or username', () => {
    expect(buildReportOwnedByQuery(user, { ids: [] })).toEqual({
      bool: { must_not: { match_all: {} } },
    });
  });
});

describe('resolveReportOwnership', () => {
  const request = httpServerMock.createKibanaRequest();
  const esClient = elasticsearchServiceMock.createClusterClient();

  it('returns the ownership fields for the resolved identity', async () => {
    mockGetReportingUserIdentity.mockResolvedValue({
      ids: ['u_profile_0'],
      apiKeyId: 'key1',
      username: 'rshared',
    });

    await expect(resolveReportOwnership({ user, request, esClient })).resolves.toEqual({
      created_by_id: ['u_profile_0'],
      created_by_api_key_id: 'key1',
    });
  });

  it('returns no ownership fields when security is disabled', async () => {
    mockGetReportingUserIdentity.mockResolvedValue({ ids: [] });

    await expect(resolveReportOwnership({ user: undefined, request, esClient })).resolves.toEqual(
      {}
    );
  });
});

describe('logUnresolvedReportOwner', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
  });

  const report = {
    _id: 'report1',
    created_by: 'rshared',
    jobtype: 'csv_searchsource',
    space_id: 'default',
  } as const;

  it('does not warn when the report has owner IDs', () => {
    logUnresolvedReportOwner(
      { ...report, created_by_id: ['u_profile_0'], created_by_api_key_id: 'key1' },
      logger
    );

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("warns that only the API key can access the report when the key's creator is unresolved", () => {
    logUnresolvedReportOwner({ ...report, created_by_api_key_id: 'key1' }, logger);

    expect(logger.warn).toHaveBeenCalledWith(
      'Could not resolve the creator of the API key that generated report report1 (job type: csv_searchsource, space: default), so only that API key can access the report.',
      { tags: ['report1'] }
    );
  });

  it('warns that the report is matched by username when no owner IDs are available', () => {
    logUnresolvedReportOwner(report, logger);

    expect(logger.warn).toHaveBeenCalledWith(
      'Could not determine a realm-aware owner for report report1 (job type: csv_searchsource, space: default), so it is matched by username only.',
      { tags: ['report1'] }
    );
  });

  it('does not warn when security is disabled', () => {
    logUnresolvedReportOwner({ ...report, created_by: false }, logger);

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
