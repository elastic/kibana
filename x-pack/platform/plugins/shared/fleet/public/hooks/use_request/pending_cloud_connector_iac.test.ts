/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  hasPendingIacConfirm,
  persistPendingCloudConnectorIac,
  setPendingCloudConnectorIac,
  takePendingCloudConnectorIac,
} from './pending_cloud_connector_iac';
import { sendUpdateCloudConnector, sendVerifyCloudConnectorIacKey } from './cloud_connector';

jest.mock('./cloud_connector', () => ({
  sendUpdateCloudConnector: jest.fn(),
  sendVerifyCloudConnectorIacKey: jest.fn(),
}));

const mockedSendUpdateCloudConnector = jest.mocked(sendUpdateCloudConnector);
const mockedSendVerifyCloudConnectorIacKey = jest.mocked(sendVerifyCloudConnectorIacKey);

describe('pending cloud connector IaC', () => {
  afterEach(() => {
    takePendingCloudConnectorIac('test-policy');
    jest.clearAllMocks();
  });

  it('stores and takes IaC for a policy name', () => {
    setPendingCloudConnectorIac('test-policy', {
      iac_key: 'sha256:abc',
      iac_blueprint_id: 'federated-identity',
      iac_blueprint_version: 'v1',
    });

    expect(takePendingCloudConnectorIac('test-policy')).toEqual({
      iac_key: 'sha256:abc',
      iac_blueprint_id: 'federated-identity',
      iac_blueprint_version: 'v1',
    });
    expect(takePendingCloudConnectorIac('test-policy')).toBeUndefined();
  });

  it('does not return IaC stored under a different policy name', () => {
    setPendingCloudConnectorIac('other-policy', { iac_key: 'sha256:abc' });

    expect(takePendingCloudConnectorIac('test-policy')).toBeUndefined();
    expect(takePendingCloudConnectorIac('other-policy')).toEqual({ iac_key: 'sha256:abc' });
  });

  it('treats a null digest as confirm state', () => {
    expect(hasPendingIacConfirm({ iac_key: null })).toBe(true);
    expect(hasPendingIacConfirm({})).toBe(false);
  });

  it('writes pending IaC onto the connector after a successful save', async () => {
    mockedSendUpdateCloudConnector.mockResolvedValue({ data: {} as any, error: null });
    setPendingCloudConnectorIac('test-policy', {
      iac_key: 'sha256:abc',
      iac_blueprint_id: 'federated-identity',
      iac_blueprint_version: 'v1',
    });

    await persistPendingCloudConnectorIac({
      policyName: 'test-policy',
      cloudConnectorId: 'connector-1',
    });

    expect(mockedSendUpdateCloudConnector).toHaveBeenCalledWith('connector-1', {
      iac_key: 'sha256:abc',
      iac_blueprint_id: 'federated-identity',
      iac_blueprint_version: 'v1',
    });
    expect(takePendingCloudConnectorIac('test-policy')).toBeUndefined();
  });

  it('skips the connector write when nothing is pending or no connector id is returned', async () => {
    mockedSendUpdateCloudConnector.mockResolvedValue({ data: {} as any, error: null });
    setPendingCloudConnectorIac('test-policy', { iac_key: 'sha256:abc' });

    await persistPendingCloudConnectorIac({
      policyName: 'test-policy',
      cloudConnectorId: undefined,
    });
    expect(mockedSendUpdateCloudConnector).not.toHaveBeenCalled();
    expect(takePendingCloudConnectorIac('test-policy')).toEqual({ iac_key: 'sha256:abc' });

    await persistPendingCloudConnectorIac({
      policyName: 'missing-policy',
      cloudConnectorId: 'connector-1',
    });
    expect(mockedSendUpdateCloudConnector).not.toHaveBeenCalled();
  });

  it('keeps pending IaC and reports the error when the connector update returns an error', async () => {
    const pending = {
      iac_key: 'sha256:abc',
      iac_blueprint_id: 'federated-identity',
      iac_blueprint_version: 'v1',
    };
    const updateError = new Error('update failed');
    mockedSendUpdateCloudConnector.mockResolvedValue({ data: null, error: updateError });
    setPendingCloudConnectorIac('test-policy', pending);
    const onError = jest.fn();

    await expect(
      persistPendingCloudConnectorIac({
        policyName: 'test-policy',
        cloudConnectorId: 'connector-1',
        onError,
      })
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledWith(updateError);
    expect(takePendingCloudConnectorIac('test-policy')).toEqual(pending);
  });

  it('keeps pending IaC and reports the error when the connector update throws', async () => {
    const pending = { iac_key: 'sha256:abc' };
    const thrown = new Error('network down');
    mockedSendUpdateCloudConnector.mockRejectedValue(thrown);
    setPendingCloudConnectorIac('test-policy', pending);
    const onError = jest.fn();

    await expect(
      persistPendingCloudConnectorIac({
        policyName: 'test-policy',
        cloudConnectorId: 'connector-1',
        onError,
      })
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledWith(thrown);
    expect(takePendingCloudConnectorIac('test-policy')).toEqual(pending);
  });

  it('wraps a non-Error throw before reporting it', async () => {
    mockedSendUpdateCloudConnector.mockRejectedValue('string failure');
    setPendingCloudConnectorIac('test-policy', { iac_key: 'sha256:abc' });
    const onError = jest.fn();

    await persistPendingCloudConnectorIac({
      policyName: 'test-policy',
      cloudConnectorId: 'connector-1',
      onError,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[0][0].message).toBe('string failure');
  });

  it('reports a failed write once and swallows a throwing handler', async () => {
    mockedSendUpdateCloudConnector.mockRejectedValue(new Error('network down'));
    setPendingCloudConnectorIac('test-policy', { iac_key: 'sha256:abc' });
    const onError = jest.fn(() => {
      throw new Error('toast service down');
    });

    await expect(
      persistPendingCloudConnectorIac({
        policyName: 'test-policy',
        cloudConnectorId: 'connector-1',
        onError,
      })
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(takePendingCloudConnectorIac('test-policy')).toEqual({ iac_key: 'sha256:abc' });
  });

  it('still swallows a failed write when no onError handler is given', async () => {
    mockedSendUpdateCloudConnector.mockRejectedValue(new Error('network down'));
    setPendingCloudConnectorIac('test-policy', { iac_key: 'sha256:abc' });

    await expect(
      persistPendingCloudConnectorIac({
        policyName: 'test-policy',
        cloudConnectorId: 'connector-1',
      })
    ).resolves.toBeUndefined();
  });

  it('does not report an error when the write succeeds or nothing is pending', async () => {
    mockedSendUpdateCloudConnector.mockResolvedValue({ data: {} as any, error: null });
    setPendingCloudConnectorIac('test-policy', { iac_key: 'sha256:abc' });
    const onError = jest.fn();

    await persistPendingCloudConnectorIac({
      policyName: 'test-policy',
      cloudConnectorId: 'connector-1',
      onError,
    });
    await persistPendingCloudConnectorIac({
      policyName: 'missing-policy',
      cloudConnectorId: 'connector-1',
      onError,
    });

    expect(onError).not.toHaveBeenCalled();
  });
});

describe('guarded cloud connector IaC write', () => {
  const guardDutyKey =
    '[{"name":"aws","policyTemplates":[{"name":"guardduty","enabledInputs":["httpjson"]}]}]';
  const guarded = {
    iac: {
      iac_key: 'sha256:updated-template',
      iac_blueprint_id: 'aws/workload_identity_federation',
      iac_blueprint_version: '1.4.0',
    },
    expected: { cloudConnectorId: 'connector-1', integrationsKey: guardDutyKey },
  };

  beforeEach(() => {
    mockedSendUpdateCloudConnector.mockResolvedValue({ data: {}, error: null } as any);
    mockedSendVerifyCloudConnectorIacKey.mockResolvedValue({ data: {}, error: null } as any);
  });

  afterEach(() => {
    takePendingCloudConnectorIac('test-policy');
    jest.clearAllMocks();
  });

  it('writes the template details to the saved identity, then re-checks it', async () => {
    const onError = jest.fn();

    await persistPendingCloudConnectorIac({
      cloudConnectorId: 'connector-1',
      integrationsKey: guardDutyKey,
      guarded,
      onError,
    });

    expect(mockedSendUpdateCloudConnector).toHaveBeenCalledWith('connector-1', guarded.iac);
    expect(mockedSendVerifyCloudConnectorIacKey).toHaveBeenCalledWith('connector-1', {});
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    ['the policy saved a different identity', 'connector-2', guardDutyKey],
    ['the policy saved without an identity', undefined, guardDutyKey],
    [
      'the enabled inputs changed after the launch',
      'connector-1',
      '[{"name":"aws","policyTemplates":[{"name":"guardduty","enabledInputs":["aws-s3","httpjson"]}]}]',
    ],
  ])('writes nothing when %s', async (_case, cloudConnectorId, integrationsKey) => {
    await persistPendingCloudConnectorIac({
      cloudConnectorId,
      integrationsKey,
      guarded,
      onError: jest.fn(),
    });

    expect(mockedSendUpdateCloudConnector).not.toHaveBeenCalled();
    expect(mockedSendVerifyCloudConnectorIacKey).not.toHaveBeenCalled();
  });

  it('writes the guarded payload, not the IaC pending for the policy, and leaves that pending', async () => {
    setPendingCloudConnectorIac('test-policy', { iac_key: 'sha256:pending' });

    await persistPendingCloudConnectorIac({
      policyName: 'test-policy',
      cloudConnectorId: 'connector-1',
      integrationsKey: guardDutyKey,
      guarded,
    });

    expect(mockedSendUpdateCloudConnector).toHaveBeenCalledTimes(1);
    expect(mockedSendUpdateCloudConnector).toHaveBeenCalledWith('connector-1', guarded.iac);
    expect(takePendingCloudConnectorIac('test-policy')).toEqual({ iac_key: 'sha256:pending' });
  });

  it('reports a failed write once, drops it and does not re-check', async () => {
    const failure = new Error('connector update failed');
    mockedSendUpdateCloudConnector.mockResolvedValue({ data: undefined, error: failure } as any);
    const onError = jest.fn();

    await persistPendingCloudConnectorIac({
      policyName: 'test-policy',
      cloudConnectorId: 'connector-1',
      integrationsKey: guardDutyKey,
      guarded,
      onError,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(mockedSendVerifyCloudConnectorIacKey).not.toHaveBeenCalled();
    // Dropped, not held for a retry: nothing is pending for the policy afterwards.
    expect(takePendingCloudConnectorIac('test-policy')).toBeUndefined();
  });

  it('reports a write that throws and still resolves', async () => {
    mockedSendUpdateCloudConnector.mockRejectedValue(new Error('network down'));
    const onError = jest.fn();

    await expect(
      persistPendingCloudConnectorIac({
        cloudConnectorId: 'connector-1',
        integrationsKey: guardDutyKey,
        guarded,
        onError,
      })
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('treats a failed re-check as success: the details were written', async () => {
    mockedSendVerifyCloudConnectorIacKey.mockRejectedValue(new Error('verify failed'));
    const onError = jest.fn();

    await persistPendingCloudConnectorIac({
      cloudConnectorId: 'connector-1',
      integrationsKey: guardDutyKey,
      guarded,
      onError,
    });

    expect(mockedSendUpdateCloudConnector).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not wait for the re-check before resolving', async () => {
    mockedSendVerifyCloudConnectorIacKey.mockReturnValue(new Promise(() => {}) as any);

    await persistPendingCloudConnectorIac({
      cloudConnectorId: 'connector-1',
      integrationsKey: guardDutyKey,
      guarded,
    });

    expect(mockedSendVerifyCloudConnectorIacKey).toHaveBeenCalledWith('connector-1', {});
  });
});
