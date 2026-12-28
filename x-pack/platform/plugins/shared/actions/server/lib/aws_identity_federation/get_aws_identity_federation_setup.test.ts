/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudSetup } from '@kbn/cloud-plugin/server';
import {
  POC_CLOUDFORMATION_TEMPLATE_URL,
  buildCloudFormationLaunchUrl,
  getAwsIdentityFederationSetup,
  getCloudFormationStackParams,
} from './get_aws_identity_federation_setup';

const TEMPLATE_URL =
  'https://example-bucket.s3.us-west-2.amazonaws.com/connector-federated-identity-wii-aws.yml';

const workloadIdentity = { getToken: jest.fn() };

const serverlessQaCloud = {
  isCloudEnabled: true,
  isServerlessEnabled: true,
  organizationId: '928646217',
  csp: 'aws',
  region: 'eu-west-1',
  cloudHost: 'eu-west-1.aws.qa.elastic.cloud',
  serverless: { projectId: 'de04b3ad9c4b4bb2afcb88c1ee596516' },
  workloadIdentity,
} as unknown as CloudSetup;

// `<host>$<es component>$<kibana component>` as the cloud plugin encodes it.
const echCloudId = `my-deployment:${Buffer.from(
  'us-east-1.aws.found.io:9243$esc0mp0nent$kb1234567890abcdef'
).toString('base64')}`;

const echProductionCloud = {
  isCloudEnabled: true,
  isServerlessEnabled: false,
  organizationId: '123456',
  cloudId: echCloudId,
  deploymentId: 'dep123',
  serverless: {},
  workloadIdentity,
} as unknown as CloudSetup;

describe('getCloudFormationStackParams', () => {
  it('describes a serverless project in qa from the cloud plugin values', () => {
    expect(getCloudFormationStackParams(serverlessQaCloud)).toEqual({
      ElasticOrganizationId: '928646217',
      ElasticCloudProvider: 'aws',
      ElasticCloudRegion: 'eu-west-1',
      ElasticCloudEnvironment: 'qa',
      ElasticResourceType: 'project',
      ElasticResourceId: 'de04b3ad9c4b4bb2afcb88c1ee596516',
    });
  });

  it('describes an ECH deployment by its Kibana component id, with csp and region from the cloud id host', () => {
    expect(getCloudFormationStackParams(echProductionCloud)).toEqual({
      ElasticOrganizationId: '123456',
      ElasticCloudProvider: 'aws',
      ElasticCloudRegion: 'us-east-1',
      ElasticCloudEnvironment: 'production',
      ElasticResourceType: 'deployment',
      ElasticResourceId: 'kb1234567890abcdef',
    });
  });

  it('returns undefined off Cloud or when a value is missing', () => {
    expect(getCloudFormationStackParams(undefined)).toBeUndefined();
    expect(getCloudFormationStackParams({ isCloudEnabled: false } as CloudSetup)).toBeUndefined();
    expect(
      getCloudFormationStackParams({
        ...serverlessQaCloud,
        organizationId: undefined,
      } as CloudSetup)
    ).toBeUndefined();
    expect(
      getCloudFormationStackParams({
        ...echProductionCloud,
        cloudId: 'broken',
      } as CloudSetup)
    ).toBeUndefined();
  });
});

describe('buildCloudFormationLaunchUrl', () => {
  it('builds a quick-create link with the template and every param_ prefilled', () => {
    const url = buildCloudFormationLaunchUrl(TEMPLATE_URL, {
      ElasticOrganizationId: '928646217',
      ElasticCloudProvider: 'aws',
      ElasticCloudRegion: 'eu-west-1',
      ElasticCloudEnvironment: 'qa',
      ElasticResourceType: 'project',
      ElasticResourceId: 'de04b3ad9c4b4bb2afcb88c1ee596516',
    });
    expect(url).toBe(
      'https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate' +
        `?templateURL=${encodeURIComponent(TEMPLATE_URL)}` +
        '&param_ElasticOrganizationId=928646217' +
        '&param_ElasticCloudProvider=aws' +
        '&param_ElasticCloudRegion=eu-west-1' +
        '&param_ElasticCloudEnvironment=qa' +
        '&param_ElasticResourceType=project' +
        '&param_ElasticResourceId=de04b3ad9c4b4bb2afcb88c1ee596516'
    );
  });
});

describe('getAwsIdentityFederationSetup', () => {
  it('disables the auth type when there is no Workload Identity Issuer client', () => {
    expect(
      getAwsIdentityFederationSetup({
        cloud: { ...serverlessQaCloud, workloadIdentity: undefined } as CloudSetup,
        cloudFormationTemplateUrl: TEMPLATE_URL,
      })
    ).toEqual({ enabled: false });
    expect(
      getAwsIdentityFederationSetup({ cloud: undefined, cloudFormationTemplateUrl: TEMPLATE_URL })
    ).toEqual({ enabled: false });
  });

  it('links the proof-of-concept template when no template URL is configured', () => {
    const setup = getAwsIdentityFederationSetup({
      cloud: serverlessQaCloud,
      cloudFormationTemplateUrl: undefined,
    });
    expect(setup.enabled).toBe(true);
    expect(setup.launchUrl).toContain(
      `templateURL=${encodeURIComponent(POC_CLOUDFORMATION_TEMPLATE_URL)}`
    );
  });

  it('enables the auth type without a link when the stack parameters cannot be resolved', () => {
    expect(
      getAwsIdentityFederationSetup({
        cloud: { ...serverlessQaCloud, organizationId: undefined } as CloudSetup,
        cloudFormationTemplateUrl: TEMPLATE_URL,
      })
    ).toEqual({ enabled: true });
  });

  it('returns the quick-create link when everything is available', () => {
    const setup = getAwsIdentityFederationSetup({
      cloud: serverlessQaCloud,
      cloudFormationTemplateUrl: TEMPLATE_URL,
    });
    expect(setup.enabled).toBe(true);
    expect(setup.launchUrl).toContain('param_ElasticResourceId=de04b3ad9c4b4bb2afcb88c1ee596516');
    expect(setup.launchUrl).toContain(`templateURL=${encodeURIComponent(TEMPLATE_URL)}`);
  });
});
