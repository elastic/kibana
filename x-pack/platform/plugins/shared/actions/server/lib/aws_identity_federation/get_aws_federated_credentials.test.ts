/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { connectorTokenClientMock } from '../connector_token_client.mock';
import {
  AWS_STS_TOKEN_TYPE,
  buildRoleSessionName,
  getAwsFederatedCredentials,
} from './get_aws_federated_credentials';

jest.mock('axios');
jest.mock('../get_custom_agents', () => ({
  getCustomAgents: () => ({ httpAgent: undefined, httpsAgent: undefined }),
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;

const logger = loggerMock.create();
const configurationUtilities = actionsConfigMock.create();
const connectorTokenClient = connectorTokenClientMock.create();
const workloadIdentity = {
  getToken: jest.fn(async () => ({ token: 'issuer-jwt', expiresAt: Date.now() + 3_600_000 })),
};

const opts = {
  authType: 'aws_identity_federation' as const,
  roleArn: 'arn:aws:iam::123456789012:role/kibana-lambda',
};

const stsResponse = (expirationEpochSeconds: number) => ({
  data: {
    AssumeRoleWithWebIdentityResponse: {
      AssumeRoleWithWebIdentityResult: {
        Credentials: {
          AccessKeyId: 'ASIAEXAMPLE',
          SecretAccessKey: 'secret',
          SessionToken: 'session-token',
          Expiration: expirationEpochSeconds,
        },
      },
    },
  },
});

const params = () => ({
  opts,
  connectorId: 'connector-1',
  connectorTokenClient,
  workloadIdentity,
  logger,
  configurationUtilities,
});

describe('getAwsFederatedCredentials', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    connectorTokenClient.get.mockResolvedValue({ hasErrors: false, connectorToken: null });
    mockedAxios.isAxiosError.mockImplementation((error: unknown) =>
      Boolean((error as { isAxiosError?: boolean })?.isAxiosError)
    );
  });

  it('exchanges the issuer token at STS and caches the serialized credentials', async () => {
    const expiration = Math.floor(Date.now() / 1000) + 3600;
    mockedAxios.post.mockResolvedValue(stsResponse(expiration));

    const serialized = await getAwsFederatedCredentials(params());

    expect(workloadIdentity.getToken).toHaveBeenCalledWith('sts.amazonaws.com');
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(
      'https://sts.amazonaws.com/'
    );
    const [url, body, config] = mockedAxios.post.mock.calls[0];
    expect(url).toBe('https://sts.amazonaws.com/');
    const form = new URLSearchParams(body as string);
    expect(form.get('Action')).toBe('AssumeRoleWithWebIdentity');
    expect(form.get('RoleArn')).toBe(opts.roleArn);
    expect(form.get('WebIdentityToken')).toBe('issuer-jwt');
    expect(form.get('RoleSessionName')).toBe('kibana-connector-1');
    expect(form.has('ExternalId')).toBe(false);
    expect(config?.headers).toMatchObject({ accept: 'application/json' });

    expect(JSON.parse(serialized)).toEqual({
      accessKeyId: 'ASIAEXAMPLE',
      secretAccessKey: 'secret',
      sessionToken: 'session-token',
      expiration: new Date(expiration * 1000).toISOString(),
    });
    expect(connectorTokenClient.create).toHaveBeenCalledWith({
      connectorId: 'connector-1',
      token: serialized,
      expiresAtMillis: new Date(expiration * 1000).toISOString(),
      tokenType: AWS_STS_TOKEN_TYPE,
    });
    expect(connectorTokenClient.update).not.toHaveBeenCalled();
  });

  it('sends the external id when configured', async () => {
    mockedAxios.post.mockResolvedValue(stsResponse(Math.floor(Date.now() / 1000) + 3600));

    await getAwsFederatedCredentials({ ...params(), opts: { ...opts, externalId: 'ext-1' } });

    const form = new URLSearchParams(mockedAxios.post.mock.calls[0][1] as string);
    expect(form.get('ExternalId')).toBe('ext-1');
  });

  it('reuses cached credentials that are not about to expire', async () => {
    const cached = {
      accessKeyId: 'ASIACACHED',
      secretAccessKey: 'cached-secret',
      sessionToken: 'cached-session',
      expiration: new Date(Date.now() + 3_600_000).toISOString(),
    };
    connectorTokenClient.get.mockResolvedValue({
      hasErrors: false,
      connectorToken: {
        id: 'token-1',
        connectorId: 'connector-1',
        tokenType: AWS_STS_TOKEN_TYPE,
        token: JSON.stringify(cached),
        createdAt: new Date().toISOString(),
        expiresAt: cached.expiration,
      },
    });

    const serialized = await getAwsFederatedCredentials(params());

    expect(JSON.parse(serialized)).toEqual(cached);
    expect(workloadIdentity.getToken).not.toHaveBeenCalled();
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('replaces cached credentials that expire within the refresh window', async () => {
    connectorTokenClient.get.mockResolvedValue({
      hasErrors: false,
      connectorToken: {
        id: 'token-1',
        connectorId: 'connector-1',
        tokenType: AWS_STS_TOKEN_TYPE,
        token: JSON.stringify({
          accessKeyId: 'ASIAOLD',
          secretAccessKey: 'old',
          sessionToken: 'old',
          expiration: new Date(Date.now() + 60_000).toISOString(),
        }),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    mockedAxios.post.mockResolvedValue(stsResponse(Math.floor(Date.now() / 1000) + 3600));

    const serialized = await getAwsFederatedCredentials(params());

    expect(JSON.parse(serialized).accessKeyId).toBe('ASIAEXAMPLE');
    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
    expect(connectorTokenClient.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'token-1', tokenType: AWS_STS_TOKEN_TYPE })
    );
  });

  it('surfaces the STS error code and message', async () => {
    mockedAxios.post.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed with status code 403',
      response: {
        status: 403,
        data: {
          Error: {
            Code: 'AccessDenied',
            Message: 'Not authorized to perform sts:AssumeRoleWithWebIdentity',
          },
        },
      },
    });

    await expect(getAwsFederatedCredentials(params())).rejects.toThrow(
      'AWS STS rejected the identity federation request (AccessDenied): Not authorized to perform sts:AssumeRoleWithWebIdentity'
    );
  });

  it('fails when Kibana has no workload identity issuer', async () => {
    await expect(
      getAwsFederatedCredentials({ ...params(), workloadIdentity: undefined })
    ).rejects.toThrow('no workload identity issuer configured');
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('rejects an incomplete STS answer', async () => {
    mockedAxios.post.mockResolvedValue({ data: {} });

    await expect(getAwsFederatedCredentials(params())).rejects.toThrow(
      'AWS STS returned an incomplete credential set.'
    );
  });

  describe('buildRoleSessionName', () => {
    it('keeps the connector id, sanitized and bounded', () => {
      expect(buildRoleSessionName('abc-123')).toBe('kibana-abc-123');
      expect(buildRoleSessionName('x'.repeat(100))).toHaveLength(64);
      expect(buildRoleSessionName('a b/c')).toBe('kibana-a-b-c');
    });
  });
});
