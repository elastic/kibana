/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import { AlertAuditAction } from '../../../../lib/alert_audit_events';
import { RuleTypeDisabledError } from '../../../../lib/errors/rule_type_disabled';
import type { RulesClientContext } from '../../../../rules_client';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import { bulkUnsnoozeAlertInstances } from './bulk_unsnooze_instances';

const makeRuleSO = (
  id: string,
  overrides: {
    version?: string;
    alertTypeId?: string;
    consumer?: string;
    snoozedInstances?: Array<{ instanceId: string; snoozedAt: string; snoozedBy: string }>;
  } = {}
) => ({
  id,
  type: RULE_SAVED_OBJECT_TYPE,
  version: overrides.version ?? 'v1',
  references: [],
  attributes: {
    name: `rule-${id}`,
    alertTypeId: overrides.alertTypeId ?? 'observability.metrics',
    consumer: overrides.consumer ?? 'alerts',
    schedule: { interval: '1m' },
    params: {},
    actions: [],
    notifyWhen: 'onActiveAlert',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    snoozedInstances: overrides.snoozedInstances ?? [],
  },
});

describe('bulkUnsnoozeAlertInstances', () => {
  const savedObjectsMock = savedObjectsRepositoryMock.create();
  const auditLoggerMock = { log: jest.fn() };
  const authorizationMock = {
    bulkEnsureAuthorized: jest.fn(),
    ensureAuthorized: jest.fn(),
  };
  const ruleTypeRegistryMock = { ensureRuleTypeEnabled: jest.fn() };
  const loggerMock = {
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  };

  const context = {
    logger: loggerMock,
    unsecuredSavedObjectsClient: savedObjectsMock,
    authorization: authorizationMock,
    auditLogger: auditLoggerMock,
    ruleTypeRegistry: ruleTypeRegistryMock,
    getUserName: async () => 'elastic',
    getProfileUid: async () => 'profile-1',
    spaceId: 'default',
  } as unknown as RulesClientContext;

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('removes multiple snoozed instances across rules in a single bulk SO update', async () => {
    const r1 = makeRuleSO('r1', {
      version: 'v1',
      snoozedInstances: [
        { instanceId: 'a1', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
        { instanceId: 'a2', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
        { instanceId: 'keep', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });
    const r2 = makeRuleSO('r2', {
      version: 'v2',
      snoozedInstances: [
        { instanceId: 'b1', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });

    savedObjectsMock.bulkGet.mockResolvedValueOnce({ saved_objects: [r1, r2] });
    savedObjectsMock.bulkUpdate.mockResolvedValueOnce({ saved_objects: [r1, r2] });

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [
        { id: 'r1', alertInstanceIds: ['a1', 'a2'] },
        { id: 'r2', alertInstanceIds: ['b1'] },
      ],
    });

    expect(savedObjectsMock.bulkUpdate).toHaveBeenCalledTimes(1);
    expect(savedObjectsMock.bulkUpdate).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: 'r1',
          version: 'v1',
          attributes: expect.objectContaining({
            snoozedInstances: [expect.objectContaining({ instanceId: 'keep' })],
          }),
        }),
        expect.objectContaining({
          id: 'r2',
          version: 'v2',
          attributes: expect.objectContaining({
            snoozedInstances: [],
          }),
        }),
      ],
      undefined
    );
    expect(auditLoggerMock.log).toHaveBeenCalledTimes(3);
    expect(auditLoggerMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ action: AlertAuditAction.UNSNOOZE, outcome: 'unknown' }),
      })
    );
    expect(res).toEqual({
      succeeded: [
        { id: 'r1', alertInstanceIds: ['a1', 'a2'] },
        { id: 'r2', alertInstanceIds: ['b1'] },
      ],
      errors: [],
    });
  });

  it('treats already-unsnoozed alerts as a successful no-op without calling bulkUpdate', async () => {
    const r1 = makeRuleSO('r1', {
      snoozedInstances: [
        { instanceId: 'other', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });
    savedObjectsMock.bulkGet.mockResolvedValueOnce({ saved_objects: [r1] });

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [{ id: 'r1', alertInstanceIds: ['not-snoozed'] }],
    });

    expect(savedObjectsMock.bulkUpdate).not.toHaveBeenCalled();
    expect(res).toEqual({
      succeeded: [{ id: 'r1', alertInstanceIds: ['not-snoozed'] }],
      errors: [],
    });
  });

  it('retries conflicted rules and reports 409 error when retries are exhausted', async () => {
    const r1 = makeRuleSO('r1', {
      version: 'v1',
      snoozedInstances: [
        { instanceId: 'a1', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });

    savedObjectsMock.bulkGet.mockResolvedValue({ saved_objects: [r1] });
    savedObjectsMock.bulkUpdate.mockResolvedValue({
      saved_objects: [
        {
          id: 'r1',
          type: RULE_SAVED_OBJECT_TYPE,
          error: { statusCode: 409, error: 'Conflict', message: 'version conflict' },
        },
      ],
    });

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [{ id: 'r1', alertInstanceIds: ['a1'] }],
    });

    expect(savedObjectsMock.bulkUpdate).toHaveBeenCalledTimes(3);
    expect(auditLoggerMock.log).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      succeeded: [],
      errors: [{ ruleId: 'r1', message: 'version conflict', statusCode: 409 }],
    });
  });

  it('reports 404 for missing rules while unsnoozing found rules', async () => {
    const r1 = makeRuleSO('r1', {
      snoozedInstances: [
        { instanceId: 'a1', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });
    savedObjectsMock.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        r1,
        {
          id: 'missing-rule',
          type: RULE_SAVED_OBJECT_TYPE,
          error: { statusCode: 404, error: 'Not Found', message: 'Saved object not found' },
        },
      ],
    });
    savedObjectsMock.bulkUpdate.mockResolvedValueOnce({ saved_objects: [r1] });

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [
        { id: 'r1', alertInstanceIds: ['a1'] },
        { id: 'missing-rule', alertInstanceIds: ['m1'] },
      ],
    });

    expect(res).toEqual({
      succeeded: [{ id: 'r1', alertInstanceIds: ['a1'] }],
      errors: [{ ruleId: 'missing-rule', message: 'Saved object not found', statusCode: 404 }],
    });
  });

  it('throws 403 when unauthorized for all rules', async () => {
    const r1 = makeRuleSO('r1');
    savedObjectsMock.bulkGet.mockResolvedValueOnce({ saved_objects: [r1] });
    authorizationMock.bulkEnsureAuthorized.mockRejectedValueOnce(Boom.forbidden('Forbidden'));

    await expect(
      bulkUnsnoozeAlertInstances(context, {
        rules: [{ id: 'r1', alertInstanceIds: ['a1'] }],
      })
    ).rejects.toThrow('Forbidden');
  });

  it('falls back to per-(ruleTypeId, consumer) authorization on mixed permissions', async () => {
    const allowedRule = makeRuleSO('r1', {
      alertTypeId: 'observability.metrics',
      consumer: 'alerts',
      snoozedInstances: [
        { instanceId: 'a1', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });
    const deniedRule = makeRuleSO('r2', {
      alertTypeId: 'observability.logs',
      consumer: 'logs',
      snoozedInstances: [
        { instanceId: 'b1', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
        { instanceId: 'b2', snoozedAt: '2026-01-01T00:00:00.000Z', snoozedBy: 'elastic' },
      ],
    });

    savedObjectsMock.bulkGet.mockResolvedValueOnce({ saved_objects: [allowedRule, deniedRule] });
    authorizationMock.bulkEnsureAuthorized.mockRejectedValueOnce(Boom.forbidden('Bulk forbidden'));
    authorizationMock.ensureAuthorized.mockImplementation(async ({ ruleTypeId }) => {
      if (ruleTypeId === 'observability.logs') {
        throw Boom.forbidden('Denied for logs');
      }
    });
    savedObjectsMock.bulkUpdate.mockResolvedValueOnce({ saved_objects: [allowedRule] });

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [
        { id: 'r1', alertInstanceIds: ['a1'] },
        { id: 'r2', alertInstanceIds: ['b1', 'b2'] },
      ],
    });

    expect(savedObjectsMock.bulkUpdate).toHaveBeenCalledTimes(1);
    expect(savedObjectsMock.bulkUpdate).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'r1' })],
      undefined
    );
    expect(auditLoggerMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ action: AlertAuditAction.UNSNOOZE, outcome: 'failure' }),
        message: expect.stringContaining('[id=b1]'),
        kibana: expect.objectContaining({
          saved_object: expect.objectContaining({ id: 'r2' }),
        }),
      })
    );
    expect(auditLoggerMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ action: AlertAuditAction.UNSNOOZE, outcome: 'failure' }),
        message: expect.stringContaining('[id=b2]'),
        kibana: expect.objectContaining({
          saved_object: expect.objectContaining({ id: 'r2' }),
        }),
      })
    );
    expect(res).toEqual({
      succeeded: [{ id: 'r1', alertInstanceIds: ['a1'] }],
      errors: [{ ruleId: 'r2', message: 'Denied for logs', statusCode: 403 }],
    });
  });

  it('preserves earlier 404 errors instead of throwing when remaining rules fail auth', async () => {
    const deniedRule = makeRuleSO('r1');
    savedObjectsMock.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        deniedRule,
        {
          id: 'missing',
          type: RULE_SAVED_OBJECT_TYPE,
          error: { statusCode: 404, error: 'Not Found', message: 'Rule not found' },
        },
      ],
    });
    authorizationMock.bulkEnsureAuthorized.mockRejectedValueOnce(Boom.forbidden('Forbidden'));

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [
        { id: 'r1', alertInstanceIds: ['a1'] },
        { id: 'missing', alertInstanceIds: ['m1'] },
      ],
    });

    expect(res).toEqual({
      succeeded: [],
      errors: [
        { ruleId: 'missing', message: 'Rule not found', statusCode: 404 },
        { ruleId: 'r1', message: 'Forbidden', statusCode: 403 },
      ],
    });
  });

  it('preserves earlier errors instead of throwing when remaining rules have disabled rule types', async () => {
    const disabledRule = makeRuleSO('r1', { alertTypeId: 'observability.metrics', consumer: 'a' });
    const deniedRule = makeRuleSO('r2', { alertTypeId: 'observability.logs', consumer: 'b' });

    savedObjectsMock.bulkGet.mockResolvedValueOnce({ saved_objects: [disabledRule, deniedRule] });
    authorizationMock.bulkEnsureAuthorized.mockRejectedValueOnce(Boom.forbidden('Bulk forbidden'));
    authorizationMock.ensureAuthorized.mockImplementation(async ({ ruleTypeId }) => {
      if (ruleTypeId === 'observability.logs') {
        throw Boom.forbidden('Denied for logs');
      }
    });
    ruleTypeRegistryMock.ensureRuleTypeEnabled.mockImplementation(() => {
      throw new RuleTypeDisabledError('License invalid', 'license_invalid');
    });

    const res = await bulkUnsnoozeAlertInstances(context, {
      rules: [
        { id: 'r1', alertInstanceIds: ['a1'] },
        { id: 'r2', alertInstanceIds: ['b1'] },
      ],
    });

    expect(res).toEqual({
      succeeded: [],
      errors: [
        { ruleId: 'r2', message: 'Denied for logs', statusCode: 403 },
        { ruleId: 'r1', message: 'License invalid', statusCode: 403 },
      ],
    });
  });

  it('throws RuleTypeDisabledError when all requested rules fail with disabled rule type', async () => {
    const disabledRule = makeRuleSO('r1');
    savedObjectsMock.bulkGet.mockResolvedValueOnce({ saved_objects: [disabledRule] });
    ruleTypeRegistryMock.ensureRuleTypeEnabled.mockImplementation(() => {
      throw new RuleTypeDisabledError('License invalid', 'license_invalid');
    });

    await expect(
      bulkUnsnoozeAlertInstances(context, {
        rules: [{ id: 'r1', alertInstanceIds: ['a1'] }],
      })
    ).rejects.toThrow(RuleTypeDisabledError);
  });
});
