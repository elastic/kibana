/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClient } from '@kbn/core/server';
import { typeRegistryMock } from '@kbn/core-saved-objects-base-server-mocks';
import type { SavedObjectsAuditOutcome } from '@kbn/core-saved-objects-server';
import type {
  CheckPrivilegesResponse,
  CheckSavedObjectsPrivileges,
} from '@kbn/security-plugin-types-server';

import { SavedObjectsSecurityExtension } from './saved_objects_security_extension';
import { auditLoggerMock } from '../audit/mocks';
import { Actions } from '../authorization';

const NAMESPACE = 'space-a';
const TYPE = 'widget';
const object = { type: TYPE, id: '1', name: 'Widget one', existingNamespaces: [] };
const KEY = `${TYPE}:1`;
const NO_DENIALS: SavedObjectsAuditOutcome = { olsDenied: new Map(), omitted: new Set() };

/** An audit scope that commits when the test calls `commit`, as the repository does. */
const createAuditScope = () => {
  const commits: Array<(outcome: SavedObjectsAuditOutcome) => void> = [];
  return {
    defer: jest.fn((commit: (outcome: SavedObjectsAuditOutcome) => void) => {
      commits.push(commit);
    }),
    commit: (outcome: SavedObjectsAuditOutcome) => commits.forEach((commit) => commit(outcome)),
  };
};

/** A security extension whose privilege check grants or denies every requested privilege. */
const setup = ({ authorized = true }: { authorized?: boolean } = {}) => {
  const actions = new Actions();
  const auditLogger = auditLoggerMock.create();
  Object.assign(auditLogger, { includeSavedObjectNames: true });
  const checkPrivileges: jest.MockedFunction<CheckSavedObjectsPrivileges> = jest.fn(
    async (privileges) =>
      ({
        hasAllRequested: authorized,
        privileges: {
          kibana: [
            ...[privileges].flat().map((privilege) => ({ privilege, authorized })),
            { privilege: actions.login, authorized: true },
          ],
        },
      }) as CheckPrivilegesResponse
  );
  const securityExtension = new SavedObjectsSecurityExtension({
    actions,
    auditLogger,
    errors: {
      decorateForbiddenError: jest.fn((error) => error),
      decorateGeneralError: jest.fn((error) => error),
    } as unknown as SavedObjectsClient['errors'],
    checkPrivileges,
    getCurrentUser: jest.fn(),
    typeRegistry: typeRegistryMock.create(),
  });
  const getEvents = () =>
    auditLogger.log.mock.calls.map(([event]) => ({
      action: event?.event?.action,
      outcome: event?.event?.outcome,
      id: event?.kibana?.saved_object?.id,
      errorCode: event?.error?.code,
    }));
  return { securityExtension, auditLogger, getEvents };
};

describe('SavedObjectsSecurityExtension with an audit scope', () => {
  it('holds the event of an allowed call until the repository commits the scope', async () => {
    const { securityExtension, getEvents } = setup();
    const auditScope = createAuditScope();

    await securityExtension.authorizeGet({ namespace: NAMESPACE, object, auditScope });
    expect(getEvents()).toEqual([]);

    auditScope.commit(NO_DENIALS);
    expect(getEvents()).toEqual([
      { action: 'saved_object_get', outcome: 'unknown', id: '1', errorCode: undefined },
    ]);
  });

  it('logs the event of an object that OLS denied as a failure with an OLS reason', async () => {
    const { securityExtension, getEvents } = setup();
    const auditScope = createAuditScope();

    await securityExtension.authorizeGet({ namespace: NAMESPACE, object, auditScope });
    auditScope.commit({ olsDenied: new Map([[KEY, { status: 'not_found' }]]), omitted: new Set() });

    expect(getEvents()).toEqual([
      { action: 'saved_object_get', outcome: 'failure', id: '1', errorCode: 'OlsDeniedError' },
    ]);
  });

  it('drops the event of an object that the repository left out of the result', async () => {
    const { securityExtension, getEvents } = setup();
    const auditScope = createAuditScope();

    await securityExtension.authorizeGet({ namespace: NAMESPACE, object, auditScope });
    auditScope.commit({ olsDenied: new Map(), omitted: new Set([KEY]) });

    expect(getEvents()).toEqual([]);
  });

  it('logs an RBAC denial at once, because the call ends with it', async () => {
    const { securityExtension, getEvents } = setup({ authorized: false });
    const auditScope = createAuditScope();

    await expect(
      securityExtension.authorizeGet({ namespace: NAMESPACE, object, auditScope })
    ).rejects.toThrow();

    expect(auditScope.defer).not.toHaveBeenCalled();
    expect(getEvents()).toEqual([
      { action: 'saved_object_get', outcome: 'failure', id: '1', errorCode: 'Error' },
    ]);
  });

  it('decides each held event of a bulk read from the outcome', async () => {
    const { securityExtension, getEvents } = setup();
    const auditScope = createAuditScope();

    await securityExtension.authorizeBulkGet({
      namespace: NAMESPACE,
      objects: [
        { ...object, id: 'visible', objectNamespaces: [NAMESPACE] },
        { ...object, id: 'hidden', objectNamespaces: [NAMESPACE] },
      ],
      auditScope,
    });
    auditScope.commit({
      olsDenied: new Map([[`${TYPE}:hidden`, { status: 'not_found' }]]),
      omitted: new Set(),
    });

    expect(getEvents()).toEqual([
      { action: 'saved_object_get', outcome: 'success', id: 'visible', errorCode: undefined },
      { action: 'saved_object_get', outcome: 'failure', id: 'hidden', errorCode: 'OlsDeniedError' },
    ]);
  });

  it.each([
    ['create', 'saved_object_create'],
    ['bulkCreate', 'saved_object_create'],
    ['update', 'saved_object_update'],
    ['bulkUpdate', 'saved_object_update'],
    ['delete', 'saved_object_delete'],
    ['bulkDelete', 'saved_object_delete'],
  ] as const)('holds the unknown event of %s', async (method, action) => {
    const { securityExtension, getEvents } = setup();
    const authorizeWrite = (auditScope: ReturnType<typeof createAuditScope>) => {
      const params = { namespace: NAMESPACE, auditScope };
      switch (method) {
        case 'create':
          return securityExtension.authorizeCreate({ ...params, object });
        case 'bulkCreate':
          return securityExtension.authorizeBulkCreate({ ...params, objects: [object] });
        case 'update':
          return securityExtension.authorizeUpdate({ ...params, object });
        case 'bulkUpdate':
          return securityExtension.authorizeBulkUpdate({ ...params, objects: [object] });
        case 'delete':
          return securityExtension.authorizeDelete({ ...params, object });
        case 'bulkDelete':
          return securityExtension.authorizeBulkDelete({ ...params, objects: [object] });
      }
    };

    const allowed = createAuditScope();
    await authorizeWrite(allowed);
    expect(getEvents()).toEqual([]);
    allowed.commit(NO_DENIALS);

    const denied = createAuditScope();
    await authorizeWrite(denied);
    denied.commit({
      olsDenied: new Map([[KEY, { status: 'forbidden', operation: 'edit' }]]),
      omitted: new Set(),
    });

    expect(getEvents()).toEqual([
      { action, outcome: 'unknown', id: '1', errorCode: undefined },
      { action, outcome: 'failure', id: '1', errorCode: 'OlsDeniedError' },
    ]);
  });

  it('logs at once without an audit scope, as before', async () => {
    const { securityExtension, getEvents } = setup();

    await securityExtension.authorizeUpdate({ namespace: NAMESPACE, object });

    expect(getEvents()).toEqual([
      { action: 'saved_object_update', outcome: 'unknown', id: '1', errorCode: undefined },
    ]);
  });
});
