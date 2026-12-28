/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SERVERLESS_HTTP_CERTIFICATE_PATH,
  SERVERLESS_HTTP_KEY_PATH,
  buildInternalIssuerUrl,
  getPocServerlessWorkloadIdentityDefaults,
} from './poc_serverless_defaults';

describe('buildInternalIssuerUrl', () => {
  it('uses the qa label of the cloud host', () => {
    expect(
      buildInternalIssuerUrl({
        csp: 'aws',
        region: 'eu-west-1',
        hosts: ['eu-west-1.aws.qa.elastic.cloud'],
      })
    ).toBe('https://workload-identity-issuer-internal.eu-west-1.aws.svc.qa.elastic.cloud');
  });

  it('falls back to the base URL for the environment and strips the csp prefix from the region', () => {
    expect(
      buildInternalIssuerUrl({
        csp: 'aws',
        region: 'aws-eu-west-1',
        hosts: [undefined, 'https://console.qa.cld.elstc.co'],
      })
    ).toBe('https://workload-identity-issuer-internal.eu-west-1.aws.svc.qa.elastic.cloud');
  });

  it('has no environment label in production', () => {
    expect(
      buildInternalIssuerUrl({
        csp: 'gcp',
        region: 'us-central1',
        hosts: ['us-central1.gcp.elastic.cloud', 'https://cloud.elastic.co'],
      })
    ).toBe('https://workload-identity-issuer-internal.us-central1.gcp.svc.elastic.cloud');
  });

  it('is undefined without csp or region', () => {
    expect(buildInternalIssuerUrl({ csp: undefined, region: 'eu-west-1', hosts: [] })).toBe(
      undefined
    );
    expect(buildInternalIssuerUrl({ csp: 'aws', region: '', hosts: [] })).toBe(undefined);
  });
});

describe('getPocServerlessWorkloadIdentityDefaults', () => {
  const serverless = {
    isServerlessEnabled: true,
    csp: 'aws',
    region: 'eu-west-1',
    hosts: ['https://console.qa.cld.elstc.co'],
  };

  it('points the client at the pod HTTP certificate when both files exist', () => {
    const fileExists = jest.fn(() => true);
    expect(getPocServerlessWorkloadIdentityDefaults({ ...serverless, fileExists })).toEqual({
      issuer_url: 'https://workload-identity-issuer-internal.eu-west-1.aws.svc.qa.elastic.cloud',
      ssl: { certificate: SERVERLESS_HTTP_CERTIFICATE_PATH, key: SERVERLESS_HTTP_KEY_PATH },
    });
    expect(fileExists).toHaveBeenCalledWith(SERVERLESS_HTTP_CERTIFICATE_PATH);
    expect(fileExists).toHaveBeenCalledWith(SERVERLESS_HTTP_KEY_PATH);
  });

  it('is undefined off serverless, without an issuer URL, or when a file is missing', () => {
    const fileExists = jest.fn(() => true);
    expect(
      getPocServerlessWorkloadIdentityDefaults({
        ...serverless,
        isServerlessEnabled: false,
        fileExists,
      })
    ).toBe(undefined);
    expect(
      getPocServerlessWorkloadIdentityDefaults({ ...serverless, csp: undefined, fileExists })
    ).toBe(undefined);
    expect(
      getPocServerlessWorkloadIdentityDefaults({
        ...serverless,
        fileExists: (path) => path === SERVERLESS_HTTP_CERTIFICATE_PATH,
      })
    ).toBe(undefined);
  });
});
