/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';

export interface CloudUsageCollectorConfig {
  isCloudEnabled: boolean;
  // Using * | undefined instead of ?: to force the calling code to list all the options (even when they can be undefined)
  trialEndDate: string | undefined;
  isElasticStaffOwned: boolean | undefined;
  isFedrampHigh: boolean | undefined;
  isElasticCloudHosted: boolean | undefined;
  organizationId: string | undefined;
  deploymentId: string | undefined;
  projectId: string | undefined;
  projectType: string | undefined;
  productTier: string | undefined;
  orchestratorTarget: string | undefined;
  organizationInTrial: boolean | undefined;
}

interface CloudUsage {
  isCloudEnabled: boolean;
  trialEndDate?: string;
  inTrial?: boolean;
  isElasticStaffOwned?: boolean;
  isFedrampHigh?: boolean;
  isElasticCloudHosted?: boolean;
  organizationId?: string;
  deploymentId?: string;
  projectId?: string;
  projectType?: string;
  productTier?: string;
  orchestratorTarget?: string;
}

export function createCloudUsageCollector(
  usageCollection: UsageCollectionSetup,
  config: CloudUsageCollectorConfig
) {
  const {
    isCloudEnabled,
    trialEndDate,
    isElasticStaffOwned,
    isFedrampHigh,
    isElasticCloudHosted,
    organizationId,
    deploymentId,
    projectId,
    projectType,
    productTier,
    orchestratorTarget,
    organizationInTrial,
  } = config;
  const trialEndDateMs = trialEndDate ? new Date(trialEndDate).getTime() : undefined;
  return usageCollection.makeUsageCollector<CloudUsage>({
    type: 'cloud',
    isReady: () => true,
    schema: {
      isCloudEnabled: {
        type: 'boolean',
        _meta: { description: 'Is the deployment running in Elastic Cloud (ESS or Serverless)?' },
      },
      trialEndDate: { type: 'date', _meta: { description: 'End of the trial period' } },
      inTrial: {
        type: 'boolean',
        _meta: { description: 'Is the organization during the trial period?' },
      },
      isElasticStaffOwned: {
        type: 'boolean',
        _meta: { description: 'Is the deploymend owned by an Elastician' },
      },
      isFedrampHigh: {
        type: 'boolean',
        _meta: { description: 'Is the deployment running on FedRAMP High?' },
      },
      isElasticCloudHosted: {
        type: 'boolean',
        _meta: {
          description:
            'Is the deployment running on Elastic Cloud Hosted (ECH)? False on ECE and self-managed.',
        },
      },
      organizationId: {
        type: 'keyword',
        _meta: {
          description: 'The Elastic Cloud Organization ID that owns the deployment/project',
        },
      },
      deploymentId: {
        type: 'keyword',
        _meta: { description: 'The ESS Deployment ID' },
      },
      projectId: {
        type: 'keyword',
        _meta: { description: 'The Serverless Project ID' },
      },
      projectType: {
        type: 'keyword',
        _meta: { description: 'The Serverless Project type' },
      },
      productTier: {
        type: 'keyword',
        _meta: { description: 'The Serverless Product Tier' },
      },
      orchestratorTarget: {
        type: 'keyword',
        _meta: { description: 'The Orchestrator Target where it is deployed (canary/non-canary)' },
      },
    },
    fetch: () => {
      return {
        isCloudEnabled,
        isElasticStaffOwned,
        isFedrampHigh,
        isElasticCloudHosted,
        organizationId,
        trialEndDate,
        ...(organizationInTrial
          ? { inTrial: true }
          : trialEndDateMs
            ? { inTrial: Date.now() <= trialEndDateMs }
            : {}),
        deploymentId,
        projectId,
        projectType,
        productTier,
        orchestratorTarget,
      };
    },
  });
}

export function registerCloudUsageCollector(
  usageCollection: UsageCollectionSetup | undefined,
  config: CloudUsageCollectorConfig
) {
  if (!usageCollection) {
    return;
  }

  const collector = createCloudUsageCollector(usageCollection, config);
  usageCollection.registerCollector(collector);
}
