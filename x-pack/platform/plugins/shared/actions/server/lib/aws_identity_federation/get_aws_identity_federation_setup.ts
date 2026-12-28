/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { AwsIdentityFederationOptions } from '@kbn/connector-specs/src/lib/serialize_connector_spec';

const AWS_QUICK_CREATE_URL =
  'https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate';

/**
 * TODO(poc): remove once the template is rendered by the IaC provisioner (or configured by the
 * platform). Static copy of the Workload Identity template used while
 * `xpack.actions.auth.awsIdentityFederation.cloudFormationTemplateUrl` is not set.
 */
export const POC_CLOUDFORMATION_TEMPLATE_URL =
  'https://cloud-iac-provisioner-dev-bharat.s3.us-west-2.amazonaws.com/connector-federated-identity-wii-aws.yml';

/** Values for the CloudFormation quick-create link, matching the template's parameter names. */
type ElasticResourceType = 'project' | 'deployment';
type ElasticCloudEnvironment = 'production' | 'staging' | 'qa';
type CloudProvider = 'aws' | 'azure' | 'gcp';

export interface CloudFormationStackParams {
  ElasticOrganizationId: string;
  ElasticCloudProvider: CloudProvider;
  ElasticCloudRegion: string;
  ElasticCloudEnvironment: ElasticCloudEnvironment;
  ElasticResourceType: ElasticResourceType;
  ElasticResourceId: string;
}

const CLOUD_PROVIDERS: readonly CloudProvider[] = ['aws', 'azure', 'gcp'];
const REGION_LABEL_REGEX = /^[a-z0-9-]+$/;

const isCloudProvider = (value: string | undefined): value is CloudProvider =>
  CLOUD_PROVIDERS.includes(value as CloudProvider);

const normalizeRegion = (region: string | undefined): string | undefined => {
  const value = region?.trim().toLowerCase();
  return value && REGION_LABEL_REGEX.test(value) ? value : undefined;
};

const getHostname = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
};

/** Decodes `<name>:<base64(host$esId$kbId)>`; the Kibana component id is the third part. */
const decodeCloudIdParts = (cloudId: string | undefined): string[] | undefined => {
  const base64Part = cloudId?.split(':')[1];
  if (!base64Part) return undefined;
  try {
    return Buffer.from(base64Part, 'base64').toString('utf8').split('$');
  } catch {
    return undefined;
  }
};

const getKibanaComponentId = (cloudId: string | undefined): string | undefined =>
  decodeCloudIdParts(cloudId)?.[2] || undefined;

const getCloudHostFromCloudId = (cloudId: string | undefined): string | undefined =>
  decodeCloudIdParts(cloudId)?.[0]?.split(':')[0] || undefined;

/** Hosts look like `<region>.<csp>.<env labels>.elastic.cloud`, e.g. `eu-west-1.aws.qa.elastic.cloud`. */
const parseElasticCloudHost = (
  host: string | undefined
): { region?: string; csp?: CloudProvider } | undefined => {
  if (!host) return undefined;
  const labels = host.toLowerCase().split(':')[0].split('.').filter(Boolean);
  if (labels.length < 3) return undefined;
  const [region, csp] = labels;
  return { region: normalizeRegion(region), csp: isCloudProvider(csp) ? csp : undefined };
};

const getEnvironmentFromHost = (host: string | undefined): ElasticCloudEnvironment | undefined => {
  if (!host) return undefined;
  const labels = host.toLowerCase().split('.');
  if (labels.includes('qa')) return 'qa';
  if (labels.includes('staging')) return 'staging';
  return 'production';
};

/**
 * Stack parameters the Workload Identity CloudFormation template needs, derived from the cloud
 * plugin the same way Fleet's cloud connector flow does. Undefined when any value is missing,
 * because the template rejects empty parameters and a partial link would only confuse.
 */
export const getCloudFormationStackParams = (
  cloud: CloudSetup | undefined
): CloudFormationStackParams | undefined => {
  if (!cloud?.isCloudEnabled) return undefined;

  const host = cloud.cloudHost || getCloudHostFromCloudId(cloud.cloudId);
  const hostInfo = parseElasticCloudHost(host);

  const resource: { type: ElasticResourceType; id?: string } =
    cloud.isServerlessEnabled && cloud.serverless?.projectId
      ? { type: 'project', id: cloud.serverless.projectId }
      : { type: 'deployment', id: getKibanaComponentId(cloud.cloudId) };

  const organizationId = cloud.organizationId;
  const cloudProvider = isCloudProvider(cloud.csp) ? cloud.csp : hostInfo?.csp;
  const cloudRegion = normalizeRegion(cloud.region) || hostInfo?.region;
  const cloudEnvironment =
    getEnvironmentFromHost(host) ?? getEnvironmentFromHost(getHostname(cloud.baseUrl));

  if (!organizationId || !cloudProvider || !cloudRegion || !cloudEnvironment || !resource.id) {
    return undefined;
  }

  return {
    ElasticOrganizationId: organizationId,
    ElasticCloudProvider: cloudProvider,
    ElasticCloudRegion: cloudRegion,
    ElasticCloudEnvironment: cloudEnvironment,
    ElasticResourceType: resource.type,
    ElasticResourceId: resource.id,
  };
};

/** Console quick-create link for `templateUrl` with every stack parameter pre-filled. */
export const buildCloudFormationLaunchUrl = (
  templateUrl: string,
  stackParams: CloudFormationStackParams
): string => {
  const query = [
    `templateURL=${encodeURIComponent(templateUrl)}`,
    ...Object.entries(stackParams).map(
      ([name, value]) => `param_${name}=${encodeURIComponent(value)}`
    ),
  ].join('&');
  return `${AWS_QUICK_CREATE_URL}?${query}`;
};

/**
 * Whether connectors can offer AWS identity federation, and the setup link to show. The auth
 * type needs a Workload Identity Issuer client; the link additionally needs a template URL and
 * a resolvable Elastic resource.
 */
export const getAwsIdentityFederationSetup = ({
  cloud,
  cloudFormationTemplateUrl = POC_CLOUDFORMATION_TEMPLATE_URL,
}: {
  cloud: CloudSetup | undefined;
  cloudFormationTemplateUrl: string | undefined;
}): AwsIdentityFederationOptions => {
  if (!cloud?.workloadIdentity) {
    return { enabled: false };
  }
  if (!cloudFormationTemplateUrl) {
    return { enabled: true };
  }
  const stackParams = getCloudFormationStackParams(cloud);
  return {
    enabled: true,
    ...(stackParams
      ? { launchUrl: buildCloudFormationLaunchUrl(cloudFormationTemplateUrl, stackParams) }
      : {}),
  };
};
