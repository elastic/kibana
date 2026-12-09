/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEnabledInputsByPolicyTemplate } from '../../../../../../../../common/services';
import type { NewPackagePolicy } from '../../../../../types';
import type {
  IacRenderedTemplate,
  IacTemplateLaunchedFor,
} from '../../../../../../../components/cloud_connector/components/iac_key_check';
import type { GuardedCloudConnectorIac } from '../../../../../../../hooks/use_request/pending_cloud_connector_iac';

/** The integration set the shared AWS setup renders and checks templates for; empty with no input on. */
export const getIdentityFederationIntegrations = (
  packageName: string,
  inputs: NewPackagePolicy['inputs']
) => {
  const policyTemplates = getEnabledInputsByPolicyTemplate({ inputs });
  return policyTemplates.length > 0 ? [{ name: packageName, policyTemplates }] : [];
};

/**
 * Template details from an Existing Identity stack-update launch, tagged with what it was for, so
 * persistPendingCloudConnectorIac writes them only to a policy saved with that identity and set.
 */
export type RecordedIacTemplate = GuardedCloudConnectorIac;

export const toRecordedIacTemplate = (
  {
    iac_key: iacKey,
    iac_blueprint_id: blueprintId,
    iac_blueprint_version: version,
  }: IacRenderedTemplate,
  { cloudConnectorId, integrations }: IacTemplateLaunchedFor
): RecordedIacTemplate => ({
  iac: { iac_key: iacKey, iac_blueprint_id: blueprintId, iac_blueprint_version: version },
  expected: { cloudConnectorId, integrationsKey: JSON.stringify(integrations) },
});
