/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';

import {
  applyVarsAtTarget,
  extractRawCredentialVars,
  getCredentialStorageScope,
  resolveVarTarget,
} from '../../../../../../../../../common';
import type { AwsIdentityFederationSetupProps } from '../../../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup';
import { AwsIdentityFederationSetup } from '../../../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup';
import { AWS_CLOUD_CONNECTOR_FIELD_NAMES } from '../../../../../../../../components/cloud_connector/constants';
import { SINGLE_ACCOUNT } from '../../../../../../../../../common/constants/cloud_connector';
import { useGetCloudConnectors } from '../../../../../../../../components/cloud_connector/hooks/use_get_cloud_connectors';
import { useGetCloudConnector } from '../../../../../../../../components/cloud_connector/hooks/use_get_cloud_connector';
import type { UpdatePolicy } from '../../../../../../../../components/cloud_connector/types';
import {
  isAwsCloudConnectorVars,
  updateInputVarsWithAwsCredentials,
} from '../../../../../../../../components/cloud_connector/utils';
import type { NewPackagePolicy, PackageInfo } from '../../../../../../types';
import { getIdentityFederationIntegrations } from '../../../single_page_layout/hooks/recorded_iac_template';

type Props = Pick<
  AwsIdentityFederationSetupProps,
  | 'cloud'
  | 'accountType'
  | 'iacTemplateUrl'
  | 'onReadyChange'
  | 'onIacTemplateRecorded'
  | 'isEditPage'
  | 'onCallbackWaitingChange'
  | 'newIdentityLaunch'
  | 'isIacUpdateOptional'
  | 'newIdentityDraft'
  | 'onNewIdentityDraftChange'
  | 'onNewIdentityLaunchChange'
> & {
  packageInfo: PackageInfo;
  packagePolicy: NewPackagePolicy;
  updatePolicy: UpdatePolicy;
};

// A stack-update launch must never write the rendered template to the saved connector: the user may
// not apply it. The host keeps the details and stores them after the policy saves; without a host
// recorder they are dropped.
const ignoreIacTemplate: AwsIdentityFederationSetupProps['onIacTemplateRecorded'] = () => {};

/** The identity's `cloud_connector_id` and role ARN, written where the package keeps credentials. */
const withAwsIdentity = (
  policy: NewPackagePolicy,
  packageInfo: PackageInfo,
  connectorId: string | undefined,
  roleArn: string | undefined
): NewPackagePolicy => {
  const vars = updateInputVarsWithAwsCredentials(
    extractRawCredentialVars(policy, packageInfo),
    roleArn ? { roleArn } : undefined
  );
  const updated = vars
    ? applyVarsAtTarget(
        policy,
        vars,
        resolveVarTarget(policy, getCredentialStorageScope(packageInfo)).target
      )
    : policy;
  return { ...updated, cloud_connector_id: connectorId };
};

/**
 * What this adapter writes to the policy: the identity id, and the role ARN and external ID values
 * it fills or clears.
 */
const ownedIdentityState = (policy: NewPackagePolicy, packageInfo: PackageInfo) => {
  const vars = extractRawCredentialVars(policy, packageInfo);
  return [
    policy.cloud_connector_id ?? undefined,
    vars?.[AWS_CLOUD_CONNECTOR_FIELD_NAMES.ROLE_ARN]?.value,
    vars?.[AWS_CLOUD_CONNECTOR_FIELD_NAMES.AWS_ROLE_ARN]?.value,
    vars?.[AWS_CLOUD_CONNECTOR_FIELD_NAMES.EXTERNAL_ID]?.value,
    vars?.[AWS_CLOUD_CONNECTOR_FIELD_NAMES.AWS_EXTERNAL_ID]?.value,
  ];
};

export function PackagePolicyAwsIdentityFederationSetup({
  packageInfo,
  packagePolicy,
  updatePolicy,
  onIacTemplateRecorded = ignoreIacTemplate,
  ...setupProps
}: Props) {
  const packageName = packageInfo.name;
  const { inputs } = packagePolicy;
  const integrations = useMemo(
    () => getIdentityFederationIntegrations(packageName, inputs),
    [packageName, inputs]
  );

  // The setup lists single-account identities when no account type is given. Resolve the same
  // default here and hand it down, so this list is always the setup's own query.
  const accountType = setupProps.accountType ?? SINGLE_ACCOUNT;
  const { data: connectors = [], isLoading: isLoadingConnectors } = useGetCloudConnectors({
    cloudProvider: 'aws',
    accountType,
    packageName,
  });

  const attachedConnectorId = packagePolicy.cloud_connector_id ?? undefined;
  // The list is paged and filtered by policy group, so the policy's own identity can be missing
  // from it while it still exists: read it by id before treating it as gone.
  const isAttachedUnlisted =
    !!attachedConnectorId &&
    !isLoadingConnectors &&
    !connectors.some(({ id }) => id === attachedConnectorId);
  const { data: attachedConnector } = useGetCloudConnector(attachedConnectorId, {
    enabled: isAttachedUnlisted,
  });
  const onConnectorIdChange = useCallback(
    (connectorId: string | undefined) => {
      // An identity not in the list yet attaches nothing; validation keeps Save disabled until
      // the list refreshes and this runs again.
      const listed = connectorId ? connectors.find((c) => c.id === connectorId) : undefined;
      const isAttachedLookup = isAttachedUnlisted && connectorId === attachedConnectorId;
      const connector = listed ?? (isAttachedLookup ? (attachedConnector ?? undefined) : undefined);
      // The setup's own list can load a render before this one. Until this list has loaded, a
      // reported identity is not known to be missing, so detaching it would drop a saved identity.
      if (connectorId && !connector && isLoadingConnectors) return;
      // Same for the policy's own identity while its lookup is in flight; `null` means it is gone.
      if (isAttachedLookup && attachedConnector === undefined) return;
      const roleArnValue =
        connector && isAwsCloudConnectorVars(connector.vars, 'aws')
          ? connector.vars.role_arn?.value
          : undefined;
      const roleArn = typeof roleArnValue === 'string' ? roleArnValue : undefined;
      const updatedPolicy = withAwsIdentity(packagePolicy, packageInfo, connector?.id, roleArn);
      // The setup reports again whenever this callback changes, so skip updates that change
      // nothing; otherwise the report and the policy update would feed each other forever. Only
      // the fields this adapter owns are compared, so a mount with no identity selected (which
      // would only add an `undefined` id and blank an empty role ARN var) updates nothing.
      const before = ownedIdentityState(packagePolicy, packageInfo);
      if (ownedIdentityState(updatedPolicy, packageInfo).every((v, i) => v === before[i])) {
        return;
      }
      updatePolicy({ updatedPolicy });
    },
    [
      connectors,
      isLoadingConnectors,
      isAttachedUnlisted,
      attachedConnectorId,
      attachedConnector,
      packageInfo,
      packagePolicy,
      updatePolicy,
    ]
  );

  return (
    <AwsIdentityFederationSetup
      // The setup renders its template for one integration set and must be remounted when the
      // enabled inputs change (see the `integrations` prop contract). The identity on the policy
      // is handed back so it stays selected and its coverage is checked again.
      key={JSON.stringify(integrations)}
      {...setupProps}
      accountType={accountType}
      telemetrySurface="package_policy_editor"
      packageName={packageName}
      integrations={integrations}
      initialConnectorId={attachedConnectorId}
      onConnectorIdChange={onConnectorIdChange}
      onIacTemplateRecorded={onIacTemplateRecorded}
    />
  );
}
