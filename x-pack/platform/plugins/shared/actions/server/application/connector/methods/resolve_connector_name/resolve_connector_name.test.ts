/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StoredAcl } from '@kbn/ols';
import type { SavedObject } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  savedObjectsRepositoryMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';

import type { ActionsAuthorization } from '../../../../authorization/actions_authorization';
import { actionsAuthorizationMock } from '../../../../authorization/actions_authorization.mock';
import type { InMemoryConnector, RawAction } from '../../../../types';
import { resolveConnectorName } from './resolve_connector_name';

const PRIVATE_ACL: StoredAcl = {
  version: [1],
  owner: { type: ['user'], id: ['u_owner'] },
  general: { access: ['none'] },
  entries: [],
};
const PUBLIC_ACL: StoredAcl = { ...PRIVATE_ACL, general: { access: ['edit'] } };
const INVALID_ACL: StoredAcl = { ...PUBLIC_ACL, version: [] };
/** Everyone can edit it, and the entry only adds access. */
const PUBLIC_WITH_ENTRY_ACL: StoredAcl = {
  ...PUBLIC_ACL,
  entries: [
    { type: ['user'], id: ['u_grantee'], access: ['use'], added_at: ['2026-10-01T00:00:00Z'] },
  ],
};
/** Everyone can run it, but only the owner can edit it. */
const EVERYONE_RUNS_ACL: StoredAcl = { ...PRIVATE_ACL, general: { access: ['use'] } };

const savedConnector = (
  id: string,
  name: string,
  acl?: StoredAcl,
  actionTypeId = '.slack'
): SavedObject<RawAction> => ({
  id,
  type: 'action',
  references: [],
  attributes: { name, actionTypeId } as RawAction,
  ...(acl && { acl }),
});

const slackConnector = (id: string) => ({ id, actionTypeId: '.slack' });

const inMemoryConnector = (overrides: Partial<InMemoryConnector> = {}): InMemoryConnector => ({
  id: 'preconfigured-slack',
  actionTypeId: '.slack',
  name: 'Slack',
  isPreconfigured: true,
  isDeprecated: false,
  isSystemAction: false,
  isConnectorTypeDeprecated: false,
  config: {},
  secrets: {},
  ...overrides,
});

const createContext = ({
  savedObjects = [],
  inMemoryConnectors = [],
  enabled = true,
  spaceId,
}: {
  savedObjects?: Array<SavedObject<RawAction>>;
  inMemoryConnectors?: InMemoryConnector[];
  enabled?: boolean;
  spaceId?: string;
} = {}) => {
  const internalSavedObjectsRepository = savedObjectsRepositoryMock.create();
  internalSavedObjectsRepository.find.mockResolvedValue({
    saved_objects: savedObjects.map((savedObject) => ({ ...savedObject, score: 1 })),
    total: savedObjects.length,
    per_page: 10000,
    page: 1,
  });

  const securityService = securityServiceMock.createStart();
  const scoped = securityServiceMock.createScopedOls();
  const ols = securityServiceMock.createOls();
  ols.asScoped.mockReturnValue(scoped);
  securityService.authz.ols = enabled ? ols : null;

  const authorization = actionsAuthorizationMock.create();
  return {
    context: {
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors,
      internalSavedObjectsRepository,
      request: httpServerMock.createKibanaRequest(),
      scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient(),
      securityService,
      spaceId,
      spaces: { getSpaceId: jest.fn().mockReturnValue('request-space') },
    },
    authorization,
    internalSavedObjectsRepository,
    scoped,
  };
};

const AMBIGUOUS_NAME_ERROR =
  'Connector name "Slack" matches more than one connector; use the connector ID';

describe('resolveConnectorName', () => {
  it('reads candidates in the resolved space through the internal repository', async () => {
    const { context, internalSavedObjectsRepository } = createContext({ spaceId: 'other-space' });

    await resolveConnectorName({ context, name: 'Team "ops" \\ Slack' });

    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      type: 'action',
      search: '"Team \\"ops\\" \\\\ Slack"',
      searchFields: ['name'],
      fields: ['name', 'actionTypeId'],
      namespaces: ['other-space'],
      perPage: 10000,
    });
  });

  it('uses the request space when no space overrides it', async () => {
    const { context, internalSavedObjectsRepository } = createContext();

    await resolveConnectorName({ context, name: 'Slack' });

    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({ namespaces: ['request-space'] })
    );
  });

  it('returns nothing when no connector has exactly that name', async () => {
    const { context } = createContext({
      savedObjects: [savedConnector('c1', 'Slack prod')],
      inMemoryConnectors: [inMemoryConnector({ name: 'Slack dev' })],
    });

    await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toBeUndefined();
  });

  it('checks the connector read privilege before any read', async () => {
    const { context, authorization, internalSavedObjectsRepository } = createContext();
    authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized to get actions'));

    await expect(resolveConnectorName({ context, name: 'Slack' })).rejects.toThrow(
      'Unauthorized to get actions'
    );
    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    expect(internalSavedObjectsRepository.find).not.toHaveBeenCalled();
  });

  describe('with a single candidate', () => {
    it('resolves a restricted connector the caller can view', async () => {
      const { context, scoped } = createContext({
        spaceId: 'other-space',
        savedObjects: [savedConnector('private', 'Slack', PRIVATE_ACL)],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('private')
      );
      expect(scoped.filterVisible).toHaveBeenCalledWith({
        type: 'action',
        spaceId: 'other-space',
        objects: [{ ...slackConnector('private'), acl: PRIVATE_ACL }],
      });
    });

    it('reports a restricted connector the caller cannot view as missing', async () => {
      const { context, scoped } = createContext({
        savedObjects: [savedConnector('private', 'Slack', PRIVATE_ACL)],
      });
      scoped.filterVisible.mockResolvedValue([]);

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toBeUndefined();
    });

    it('decides nothing while object-level security is disabled', async () => {
      const { context, scoped } = createContext({
        enabled: false,
        savedObjects: [savedConnector('private', 'Slack', PRIVATE_ACL)],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('private')
      );
      expect(scoped.filterVisible).not.toHaveBeenCalled();
    });
  });

  describe('with duplicate names', () => {
    it.each([
      ['a restricted saved connector', [savedConnector('private', 'Slack', PRIVATE_ACL)], []],
      ['a connector with a damaged ACL', [savedConnector('damaged', 'Slack', INVALID_ACL)], []],
      [
        'a restricted saved connector next to an in-memory one',
        [savedConnector('private', 'Slack', PRIVATE_ACL)],
        [inMemoryConnector()],
      ],
    ])('fails with %s among the candidates', async (_, restricted, inMemoryConnectors) => {
      const { context } = createContext({
        savedObjects: [savedConnector('public', 'Slack'), ...restricted],
        inMemoryConnectors,
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).rejects.toThrow(
        AMBIGUOUS_NAME_ERROR
      );
    });

    it('fails the same way whatever the caller can view', async () => {
      const savedObjects = [
        savedConnector('public', 'Slack', PUBLIC_ACL),
        savedConnector('private', 'Slack', PRIVATE_ACL),
      ];
      const owner = createContext({ savedObjects });
      owner.scoped.getPrincipal.mockResolvedValue({ type: 'user', id: 'u_owner' });
      const stranger = createContext({ savedObjects });
      stranger.scoped.getPrincipal.mockResolvedValue({ type: 'user', id: 'u_stranger' });
      stranger.scoped.filterVisible.mockResolvedValue([]);
      const serviceAccount = createContext({ savedObjects });
      serviceAccount.scoped.getPrincipal.mockResolvedValue({
        type: 'service_account',
        id: 'workflow/sa',
      });

      for (const { context, scoped } of [owner, stranger, serviceAccount]) {
        await expect(resolveConnectorName({ context, name: 'Slack' })).rejects.toThrow(
          AMBIGUOUS_NAME_ERROR
        );
        expect(scoped.getPrincipal).not.toHaveBeenCalled();
        expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
        expect(scoped.filterVisible).not.toHaveBeenCalled();
      }
    });

    it.each([
      ['an entry that only adds access', PUBLIC_WITH_ENTRY_ACL],
      ['general access that lets everyone run it', EVERYONE_RUNS_ACL],
    ])('keeps the first match when a candidate has %s', async (_, acl) => {
      const { context, scoped } = createContext({
        savedObjects: [savedConnector('first', 'Slack', acl), savedConnector('second', 'Slack')],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('first')
      );
      expect(scoped.filterVisible).toHaveBeenCalledTimes(1);
    });

    it('keeps the first match when everyone can run every candidate', async () => {
      const { context } = createContext({
        savedObjects: [
          savedConnector('first', 'Slack'),
          savedConnector('prod', 'Slack prod'),
          savedConnector('second', 'Slack', PUBLIC_ACL),
        ],
        inMemoryConnectors: [inMemoryConnector()],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('first')
      );
    });

    it('lists in-memory connectors after saved ones', async () => {
      const { context } = createContext({
        savedObjects: [savedConnector('saved', 'Slack')],
        inMemoryConnectors: [inMemoryConnector()],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('saved')
      );
    });

    it('keeps the first match while object-level security is disabled', async () => {
      const { context } = createContext({
        enabled: false,
        savedObjects: [
          savedConnector('private', 'Slack', PRIVATE_ACL),
          savedConnector('public', 'Slack'),
        ],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('private')
      );
    });
  });

  describe('with an expected connector type', () => {
    it('prefers a connector of that type, compared without the leading dot', async () => {
      const { context } = createContext({
        savedObjects: [
          savedConnector('webhook', 'Slack', undefined, '.webhook'),
          savedConnector('slack', 'Slack'),
        ],
      });

      await expect(
        resolveConnectorName({ context, name: 'Slack', actionTypeId: 'slack' })
      ).resolves.toEqual(slackConnector('slack'));
    });

    it('decides whether the name is ambiguous among the connectors of that type only', async () => {
      const { context } = createContext({
        savedObjects: [
          savedConnector('private-webhook', 'Slack', PRIVATE_ACL, '.webhook'),
          savedConnector('slack', 'Slack'),
        ],
      });

      await expect(
        resolveConnectorName({ context, name: 'Slack', actionTypeId: '.slack' })
      ).resolves.toEqual(slackConnector('slack'));
    });

    it('fails when the name matches several connectors of that type', async () => {
      const { context } = createContext({
        savedObjects: [
          savedConnector('public', 'Slack'),
          savedConnector('private', 'Slack', PRIVATE_ACL),
          savedConnector('webhook', 'Slack', undefined, '.webhook'),
        ],
      });

      await expect(
        resolveConnectorName({ context, name: 'Slack', actionTypeId: '.slack' })
      ).rejects.toThrow(AMBIGUOUS_NAME_ERROR);
    });

    it('keeps every connector with the name when none has that type', async () => {
      const { context } = createContext({
        savedObjects: [savedConnector('webhook', 'Slack', undefined, '.webhook')],
      });

      await expect(
        resolveConnectorName({ context, name: 'Slack', actionTypeId: '.slack' })
      ).resolves.toEqual({ id: 'webhook', actionTypeId: '.webhook' });
    });
  });

  describe('in-memory connectors', () => {
    it('resolves an in-memory connector by name', async () => {
      const { context } = createContext({ inMemoryConnectors: [inMemoryConnector()] });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toEqual(
        slackConnector('preconfigured-slack')
      );
    });

    it('leaves out system connectors, as listing connectors does', async () => {
      const { context } = createContext({
        inMemoryConnectors: [inMemoryConnector({ id: 'system-slack', isSystemAction: true })],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toBeUndefined();
    });

    it('leaves out inference connectors without an endpoint, as listing connectors does', async () => {
      const { context } = createContext({
        inMemoryConnectors: [
          inMemoryConnector({
            id: 'inference',
            actionTypeId: '.inference',
            config: { inferenceId: 'missing' },
          }),
        ],
      });
      context.scopedClusterClient.asInternalUser.inference.get.mockResolvedValue({
        endpoints: [],
      });

      await expect(resolveConnectorName({ context, name: 'Slack' })).resolves.toBeUndefined();
    });
  });
});
