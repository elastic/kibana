/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';

import { ENABLE_IAC_PROVISIONER_FLAG } from '../../../common/constants';
import { AWS_CLOUD_PROVIDER } from '../../../common/types/models/cloud_connector';
import type { CloudProvider } from '../../../common/types/models/cloud_connector';

import { appContextService } from '..';

import { isAgentlessEnabled } from './agentless';

/**
 * Agentless environments only, behind the `fleet.enableIacProvisioner` flag; on-prem support waits
 * on https://github.com/elastic/security-team/issues/18240. The service URL and TLS belong to the
 * `cloudIacProvisioner` plugin.
 */
export const isIacProvisionerEnabled = async (): Promise<boolean> => {
  if (!isAgentlessEnabled()) {
    return false;
  }

  const featureFlags = appContextService.getFeatureFlags();
  if (!featureFlags) {
    return false;
  }

  return await firstValueFrom(featureFlags.getBooleanValue$(ENABLE_IAC_PROVISIONER_FLAG, false));
};

// Providers the IaC Provisioner has blueprints for. A new provider also needs the `provider`
// literal in server/types/rest_spec/iac_provisioner.ts and common/types/rest_spec/iac_provisioner.ts,
// the `cloudProvider !== AWS_CLOUD_PROVIDER` narrowing in
// server/services/cloud_connectors/iac_key_verification.ts, and the launch URLs in
// public/components/cloud_connector/utils.ts.
const IAC_PROVISIONER_SUPPORTED_PROVIDERS: readonly CloudProvider[] = [AWS_CLOUD_PROVIDER];

/**
 * Gates every IaC-key check: IaCP must be enabled AND have blueprints for this provider, so
 * keyless Azure/GCP connectors are never flagged for an upgrade that has no dynamic template.
 */
export const isIacProvisionerSupportedFor = async (provider: CloudProvider): Promise<boolean> =>
  IAC_PROVISIONER_SUPPORTED_PROVIDERS.includes(provider) && (await isIacProvisionerEnabled());
