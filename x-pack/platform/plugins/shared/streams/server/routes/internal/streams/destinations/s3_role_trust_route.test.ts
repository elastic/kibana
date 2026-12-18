/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { S3_ROLE_ARN_AUTH_FEATURE_FLAG } from '../../../../../common';
import { getS3RoleTrustRoute } from './s3_role_trust_route';

const route = getS3RoleTrustRoute['GET /internal/streams/destinations/_s3_role_trust'];

const callHandler = ({
  flagEnabled = true,
  issuerBaseUrl,
  organizationId,
}: {
  flagEnabled?: boolean;
  issuerBaseUrl?: string;
  organizationId?: string;
} = {}) => {
  const getBooleanValue = jest.fn(async () => flagEnabled);
  const resolveTargetId = jest.fn(() => 'dev');
  const response = route.handler({
    request: {},
    context: { core: Promise.resolve({ featureFlags: { getBooleanValue } }) },
    logger: loggingSystemMock.createLogger(),
    telemetry: {
      startTrackingEndpointLatency: () => () => {},
      reportStreamsStateError: jest.fn(),
    },
    server: {
      config: { wii: { issuerBaseUrl } },
      cloud: organizationId ? { organizationId } : undefined,
    },
    resolveTargetId,
  } as never);
  return { response, getBooleanValue, resolveTargetId };
};

describe('GET /internal/streams/destinations/_s3_role_trust handler', () => {
  it('is a 404 when the feature flag is off', async () => {
    const { response, getBooleanValue, resolveTargetId } = callHandler({ flagEnabled: false });

    await expect(response).rejects.toMatchObject({ output: { statusCode: 404 } });
    expect(getBooleanValue).toHaveBeenCalledWith(S3_ROLE_ARN_AUTH_FEATURE_FLAG, false);
    expect(resolveTargetId).not.toHaveBeenCalled();
  });

  it('takes the subject from the target id', async () => {
    const { response } = callHandler();

    await expect(response).resolves.toEqual({
      audience: 'sts.amazonaws.com',
      subject: 'project:dev',
    });
  });

  it('builds the issuer from the issuer base URL and the organization id', async () => {
    const { response } = callHandler({
      issuerBaseUrl: 'https://d225kmthjy2fuf.cloudfront.net/',
      organizationId: '10',
    });

    await expect(response).resolves.toEqual({
      audience: 'sts.amazonaws.com',
      subject: 'project:dev',
      issuer: 'https://d225kmthjy2fuf.cloudfront.net/orgs/10',
    });
  });

  it('keeps the path of the issuer base URL', async () => {
    const { response } = callHandler({
      issuerBaseUrl: 'https://issuer.example/base/',
      organizationId: '10',
    });

    await expect(response).resolves.toMatchObject({
      issuer: 'https://issuer.example/base/orgs/10',
    });
  });

  it('drops every trailing slash of the issuer base URL', async () => {
    const { response } = callHandler({
      issuerBaseUrl: 'https://issuer.example/base//',
      organizationId: '10',
    });

    await expect(response).resolves.toMatchObject({
      issuer: 'https://issuer.example/base/orgs/10',
    });
  });

  it.each([
    ['the issuer base URL', { organizationId: '10' }],
    ['the organization id', { issuerBaseUrl: 'https://wii.example' }],
  ])('leaves the issuer out without %s', async (_, settings) => {
    const { response } = callHandler(settings);

    await expect(response).resolves.not.toHaveProperty('issuer');
  });
});
