/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { PROFILE_API_ROUTE, PROFILE_DELETED_RULES_API_ROUTE } from '../../common/api_paths';
import type { BoostProfile, BoostRule } from '../../common/types';
import { loadCoverage } from '../lib/load_coverage';
import { registerDeleteRoutes } from './delete_routes';

// The previews read the coverage, which resolves every index and data stream.
jest.mock('../lib/load_coverage', () => ({ loadCoverage: jest.fn() }));

const loadCoverageMock = jest.mocked(loadCoverage);

const PROFILE_NAME = 'catalog-fast';

const PROFILES = {
  [PROFILE_NAME]: {
    name: PROFILE_NAME,
    type: 'indices',
    is_builtin: false,
    min_boost: 1,
    max_boost: 3,
    availability: 'base',
    prewarm: 'false',
    pinned: 'false',
  },
};

const createRule = (name: string, profile = PROFILE_NAME): BoostRule => ({
  name,
  index_pattern: `${name}-*`,
  boost_profile: profile,
  priority: 0,
  is_builtin: false,
});

const responseError = (statusCode: number, reason: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'exception', reason } },
    headers: {},
    warnings: [],
    meta: {} as DiagnosticResult['meta'],
  });

interface EsRequest {
  method: string;
  path: string;
}

type DeleteHandler = (path: string) => Promise<void> | void;

interface SetupOptions {
  /** The rules the user confirmed; all the rules using the profile unless set. */
  confirmedRuleNames?: string[];
  canDeleteProfile?: boolean;
}

const setup = (
  rules: BoostRule[],
  onDelete: DeleteHandler = () => {},
  {
    confirmedRuleNames = rules
      .filter(({ boost_profile: profile }) => profile === PROFILE_NAME)
      .map(({ name }) => name),
    canDeleteProfile = true,
  }: SetupOptions = {}
) => {
  const router = httpServiceMock.createRouter();
  registerDeleteRoutes(router);
  const route = router.delete.mock.calls.find(([{ path }]) => path === PROFILE_API_ROUTE);
  if (!route) {
    throw new Error('Expected the route that deletes a profile');
  }
  const [, handler] = route;

  const core = coreMock.createRequestHandlerContext();
  const { request } = core.elasticsearch.client.asCurrentUser.transport;
  core.elasticsearch.client.asCurrentUser.security.hasPrivileges.mockResolvedValue({
    has_all_requested: canDeleteProfile,
    username: 'manager',
    cluster: { manage_boost_profiles: canDeleteProfile },
    index: {},
    application: {},
  });
  const deletedPaths: string[] = [];
  request.mockImplementation(async (params) => {
    const { method, path } = params as EsRequest;
    if (method === 'DELETE') {
      await onDelete(path);
      deletedPaths.push(path);
      return {};
    }
    return path === '/_boost/profile'
      ? PROFILES
      : Object.fromEntries(rules.map((rule) => [rule.name, rule]));
  });

  const deleteProfile = () =>
    handler(
      coreMock.createCustomRequestHandlerContext({ core }),
      httpServerMock.createKibanaRequest({
        method: 'delete',
        params: { name: PROFILE_NAME },
        body: { ruleNames: confirmedRuleNames },
      }),
      kibanaResponseFactory
    );
  return { deleteProfile, deletedPaths };
};

describe('DELETE a boost profile', () => {
  it('deletes the rules that use the profile, then the profile', async () => {
    const { deleteProfile, deletedPaths } = setup([
      createRule('catalog'),
      createRule('catalog-eu'),
      createRule('logs', 'logs-recent'),
    ]);

    const response = await deleteProfile();

    expect(response.status).toBe(200);
    expect(deletedPaths).toEqual([
      '/_boost/rule/catalog',
      '/_boost/rule/catalog-eu',
      `/_boost/profile/${PROFILE_NAME}`,
    ]);
  });

  it('deletes nothing when rules started using the profile after it was confirmed', async () => {
    const { deleteProfile, deletedPaths } = setup(
      [createRule('catalog'), createRule('catalog-eu')],
      undefined,
      { confirmedRuleNames: ['catalog'] }
    );

    const response = await deleteProfile();

    expect(response.status).toBe(409);
    expect(response.payload.attributes).toEqual({
      ruleCount: 2,
      failures: [],
      unconfirmedRuleNames: ['catalog-eu'],
    });
    expect(deletedPaths).toEqual([]);
  });

  it('deletes nothing when the user can delete rules but not profiles', async () => {
    const { deleteProfile, deletedPaths } = setup([createRule('catalog')], undefined, {
      canDeleteProfile: false,
    });

    const response = await deleteProfile();

    expect(response.status).toBe(403);
    expect(deletedPaths).toEqual([]);
  });

  it('deletes nothing when a default rule uses the profile along with custom rules', async () => {
    const { deleteProfile, deletedPaths } = setup([
      createRule('catalog'),
      { ...createRule('default_indices'), is_builtin: true },
    ]);

    const response = await deleteProfile();

    expect(response.status).toBe(400);
    expect(deletedPaths).toEqual([]);
  });

  it('keeps the profile when some of its rules fail to delete, listing them', async () => {
    const { deleteProfile, deletedPaths } = setup(
      [createRule('catalog'), createRule('catalog-eu'), createRule('catalog-us')],
      (path) => {
        if (path === '/_boost/rule/catalog-eu') {
          throw responseError(409, 'rule is being updated');
        }
        if (path === '/_boost/rule/catalog-us') {
          throw new Error('socket hang up');
        }
      }
    );

    const response = await deleteProfile();

    // The failures differ, so the response can't take the status of one of them.
    expect(response.status).toBe(500);
    expect(response.payload).toEqual({
      message: `Unable to delete 2 of the 3 boost rules using [${PROFILE_NAME}], so the profile was kept`,
      attributes: {
        ruleCount: 3,
        failures: [
          { name: 'catalog-eu', status: '409 Conflict', reason: 'rule is being updated' },
          { name: 'catalog-us', reason: 'socket hang up' },
        ],
      },
    });
    expect(deletedPaths).toEqual(['/_boost/rule/catalog']);
  });

  it('responds with the status the failed rules share', async () => {
    const { deleteProfile } = setup([createRule('catalog'), createRule('catalog-eu')], () => {
      throw responseError(403, 'action is unauthorized');
    });

    const response = await deleteProfile();

    expect(response.status).toBe(403);
    expect(response.payload.attributes.failures).toHaveLength(2);
  });

  it('deletes the profile when a rule is already gone', async () => {
    const { deleteProfile, deletedPaths } = setup([createRule('catalog')], (path) => {
      if (path === '/_boost/rule/catalog') {
        throw responseError(404, 'boost rule [catalog] not found');
      }
    });

    const response = await deleteProfile();

    expect(response.status).toBe(200);
    expect(deletedPaths).toEqual([`/_boost/profile/${PROFILE_NAME}`]);
  });

  it('says its rules are gone when only the profile fails to delete', async () => {
    const { deleteProfile } = setup([createRule('catalog'), createRule('catalog-eu')], (path) => {
      if (path === `/_boost/profile/${PROFILE_NAME}`) {
        throw responseError(409, 'profile is being updated');
      }
    });

    const response = await deleteProfile();

    expect(response.status).toBe(409);
    expect(response.payload).toEqual({
      message: 'profile is being updated',
      attributes: { ruleCount: 2, failures: [] },
    });
  });

  it('says its rules are gone when the profile fails to delete without a response', async () => {
    const { deleteProfile, deletedPaths } = setup([createRule('catalog')], (path) => {
      if (path === `/_boost/profile/${PROFILE_NAME}`) {
        throw new Error('socket hang up');
      }
    });

    const response = await deleteProfile();

    expect(deletedPaths).toEqual(['/_boost/rule/catalog']);
    expect(response.status).toBe(500);
    expect(response.payload).toEqual({
      message: 'socket hang up',
      attributes: { ruleCount: 1, failures: [] },
    });
  });

  it("responds with Elasticsearch's error when a profile without rules fails to delete", async () => {
    const { deleteProfile } = setup([], () => {
      throw responseError(409, 'profile is being updated');
    });

    const response = await deleteProfile();

    expect(response.status).toBe(409);
    expect(response.payload.message).toBe('profile is being updated');
    expect(response.payload.attributes).not.toHaveProperty('ruleCount');
  });

  it('deletes a few rules at a time', async () => {
    let inFlight = 0;
    let mostInFlight = 0;
    const rules = Array.from({ length: 25 }, (_, index) => createRule(`catalog-${index}`));
    const { deleteProfile, deletedPaths } = setup(rules, async () => {
      inFlight++;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight--;
    });

    const response = await deleteProfile();

    expect(response.status).toBe(200);
    expect(deletedPaths).toHaveLength(rules.length + 1);
    expect(mostInFlight).toBe(10);
  });
});

describe('GET the rules deleting a boost profile also deletes', () => {
  const createProfile = (isBuiltin = false): BoostProfile => ({
    name: PROFILE_NAME,
    type: 'indices',
    is_builtin: isBuiltin,
    min_boost: 1,
    max_boost: 3,
    availability: 'base',
    prewarm: false,
    pinned: false,
  });

  const getDeletedRules = (profiles: BoostProfile[], rules: BoostRule[]) => {
    loadCoverageMock.mockResolvedValue({
      rules,
      profiles,
      explanations: [{ name: 'catalog-1', type: 'indices', matchedRuleNames: ['catalog'] }],
      dataStreams: [],
    });
    const router = httpServiceMock.createRouter();
    registerDeleteRoutes(router);
    const route = router.get.mock.calls.find(
      ([{ path }]) => path === PROFILE_DELETED_RULES_API_ROUTE
    );
    if (!route) {
      throw new Error('Expected the route that lists the rules deleting a profile also deletes');
    }
    const [, handler] = route;
    return handler(
      coreMock.createCustomRequestHandlerContext({ core: coreMock.createRequestHandlerContext() }),
      httpServerMock.createKibanaRequest({ params: { name: PROFILE_NAME } }),
      kibanaResponseFactory
    );
  };

  it('lists the rules that use the profile, with what their targets fall back to', async () => {
    const response = await getDeletedRules(
      [createProfile()],
      [createRule('catalog'), createRule('logs', 'logs-recent')]
    );

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      rules: [
        {
          name: 'catalog',
          fallbacks: [{ name: 'catalog-1', nextRuleName: undefined, nextProfileName: undefined }],
        },
      ],
    });
  });

  it.each([
    [
      'an Elastic-managed profile',
      createProfile(true),
      [],
      `Boost profile [${PROFILE_NAME}] is Elastic-managed and can't be deleted`,
    ],
    [
      'a profile a default rule uses',
      createProfile(),
      [{ ...createRule('default_indices'), is_builtin: true }],
      `Boost profile [${PROFILE_NAME}] is used by the default rule [default_indices] and can't be deleted`,
    ],
  ])('rejects %s, like deleting it does', async (_, profile, rules, message) => {
    const response = await getDeletedRules([profile], rules);

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message });
  });

  it('responds 404 to a profile that does not exist', async () => {
    const response = await getDeletedRules([], []);

    expect(response.status).toBe(404);
  });
});
