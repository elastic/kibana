/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import { render, waitFor } from '@testing-library/react';

import type { AwsIdentityFederationSetupProps } from '../../../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup';
import { useGetCloudConnectors } from '../../../../../../../../components/cloud_connector/hooks/use_get_cloud_connectors';
import { useGetCloudConnector } from '../../../../../../../../components/cloud_connector/hooks/use_get_cloud_connector';
import type { UpdatePolicy } from '../../../../../../../../components/cloud_connector/types';
import type { NewPackagePolicy, PackageInfo } from '../../../../../../types';

import { PackagePolicyAwsIdentityFederationSetup } from './package_policy_aws_identity_federation_setup';

// Like the real setup, this reports its identity from an effect that runs again whenever the
// `onConnectorIdChange` it was given changes, which is what makes a non-converging attach loop.
let mockReportedConnectorId: string | undefined = 'connector-1';
const mockSetupProps = jest.fn();
jest.mock(
  '../../../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup',
  () => ({
    AwsIdentityFederationSetup: (props: AwsIdentityFederationSetupProps) => {
      const { onConnectorIdChange } = props;
      mockSetupProps(props);
      useEffect(() => {
        onConnectorIdChange?.(mockReportedConnectorId, 'First');
      }, [onConnectorIdChange]);
      return <div data-test-subj="identityFederationSetup" />;
    },
  })
);
jest.mock('../../../../../../../../components/cloud_connector/hooks/use_get_cloud_connectors');
jest.mock('../../../../../../../../components/cloud_connector/hooks/use_get_cloud_connector');
const lookupAnswers = (data: unknown) =>
  jest.mocked(useGetCloudConnector).mockReturnValue({
    data,
    isLoading: data === undefined,
  } as unknown as ReturnType<typeof useGetCloudConnector>);

const roleArn = 'arn:aws:iam::123456789012:role/ElasticFederatedIdentity';
const MAX_APPLIED_UPDATES = 5;

const packageWithRoleArnVar = (varName: string): PackageInfo =>
  ({
    name: 'aws',
    version: '8.17.0',
    vars: [{ name: varName, type: 'text', title: 'Role ARN' }],
    var_groups: [
      {
        name: 'credential_type',
        title: 'Setup Access',
        selector_title: 'Preferred method',
        required: true,
        options: [
          { name: 'identity_federation', title: 'Identity Federation', provider: 'aws', vars: [] },
        ],
      },
    ],
  }) as unknown as PackageInfo;

const policyWithRoleArnVar = (varName: string): NewPackagePolicy =>
  ({
    name: 'aws-1',
    namespace: 'default',
    policy_ids: [],
    supports_agentless: true,
    var_group_selections: { credential_type: 'identity_federation' },
    vars: { [varName]: { type: 'text', value: undefined } },
    inputs: [{ type: 'httpjson', enabled: true, policy_template: 'guardduty', streams: [] }],
  }) as unknown as NewPackagePolicy;

/** Keeps the policy in state, as the create page does, so each update re-renders the adapter. */
const Host = ({
  packageInfo,
  initialPolicy,
  onUpdate,
  onPolicy,
  ...setupProps
}: {
  packageInfo: PackageInfo;
  initialPolicy: NewPackagePolicy;
  onUpdate: UpdatePolicy;
  onPolicy: (policy: NewPackagePolicy) => void;
} & Pick<
  AwsIdentityFederationSetupProps,
  'isEditPage' | 'packagePolicyId' | 'newIdentityLaunch' | 'onNewIdentityLaunchChange'
>) => {
  const [policy, setPolicy] = useState(initialPolicy);
  const appliedUpdates = useRef(0);
  onPolicy(policy);
  return (
    <PackagePolicyAwsIdentityFederationSetup
      {...setupProps}
      packageInfo={packageInfo}
      packagePolicy={policy}
      updatePolicy={(update) => {
        onUpdate(update);
        // Stop applying after a few updates so a non-converging attach fails the assertion
        // below instead of looping until the test runner runs out of memory.
        if (appliedUpdates.current < MAX_APPLIED_UPDATES) {
          appliedUpdates.current += 1;
          setPolicy(update.updatedPolicy);
        }
      }}
    />
  );
};

describe('PackagePolicyAwsIdentityFederationSetup attaching the reported identity', () => {
  beforeEach(() => {
    mockReportedConnectorId = 'connector-1';
    // By default an identity missing from the list does not exist any more.
    lookupAnswers(null);
    jest.mocked(useGetCloudConnectors).mockReturnValue({
      data: [
        {
          id: 'connector-1',
          name: 'First',
          cloudProvider: 'aws',
          accountType: 'single-account',
          vars: { role_arn: { type: 'text', value: roleArn } },
          packagePolicyCount: 0,
          created_at: '2026-11-26T10:00:00.000Z',
          updated_at: '2026-11-26T10:00:00.000Z',
        },
      ],
      isLoading: false,
    } as unknown as ReturnType<typeof useGetCloudConnectors>);
  });

  it.each([['role_arn'], ['aws.role_arn']])(
    'attaches the identity once when the package stores the role ARN as %s',
    async (varName) => {
      const onUpdate = jest.fn();
      let latest: NewPackagePolicy | undefined;

      render(
        <Host
          packageInfo={packageWithRoleArnVar(varName)}
          initialPolicy={policyWithRoleArnVar(varName)}
          onUpdate={onUpdate}
          onPolicy={(policy) => {
            latest = policy;
          }}
        />
      );

      await waitFor(() => expect(latest?.cloud_connector_id).toBe('connector-1'));
      expect(latest?.vars?.[varName]?.value).toBe(roleArn);
      expect(onUpdate).toHaveBeenCalledTimes(1);
    }
  );

  it('attaches the identity once when the package has no role ARN var to fill', async () => {
    const onUpdate = jest.fn();
    let latest: NewPackagePolicy | undefined;
    const withoutVar = { ...policyWithRoleArnVar('role_arn'), vars: {} } as NewPackagePolicy;

    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={withoutVar}
        onUpdate={onUpdate}
        onPolicy={(policy) => {
          latest = policy;
        }}
      />
    );

    await waitFor(() => expect(latest?.cloud_connector_id).toBe('connector-1'));
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('makes no policy update when it mounts with no identity selected', async () => {
    mockReportedConnectorId = undefined;
    const onUpdate = jest.fn();

    const { findByTestId } = render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={policyWithRoleArnVar('role_arn')}
        onUpdate={onUpdate}
        onPolicy={() => {}}
      />
    );

    await findByTestId('identityFederationSetup');
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each([['external_id'], ['aws.credentials.external_id']])(
    'clears an inherited %s even when the identity and role ARN already match',
    async (externalIdVar) => {
      const onUpdate = jest.fn();
      let latest: NewPackagePolicy | undefined;
      const packageInfo = packageWithRoleArnVar('role_arn');
      (packageInfo as { vars: unknown[] }).vars.push({
        name: externalIdVar,
        type: 'text',
        title: 'External ID',
      });
      const copied = {
        ...policyWithRoleArnVar('role_arn'),
        cloud_connector_id: 'connector-1',
        vars: {
          role_arn: { type: 'text', value: roleArn },
          [externalIdVar]: { type: 'text', value: 'inherited-external-id' },
        },
      } as unknown as NewPackagePolicy;

      render(
        <Host
          packageInfo={packageInfo}
          initialPolicy={copied}
          onUpdate={onUpdate}
          onPolicy={(policy) => {
            latest = policy;
          }}
        />
      );

      await waitFor(() => expect(latest?.vars?.[externalIdVar]?.value).toBeUndefined());
      expect(onUpdate).toHaveBeenCalledTimes(1);
    }
  );

  it('queries the default account type of the setup when the host passes none (edit page)', async () => {
    // The define step always passes an account type; this pins the adapter to the setup's
    // own query for a host that omits it.
    jest.mocked(useGetCloudConnectors).mockImplementation(
      (filters) =>
        (filters?.accountType === 'single-account'
          ? {
              data: [
                {
                  id: 'connector-1',
                  name: 'First',
                  cloudProvider: 'aws',
                  accountType: 'single-account',
                  vars: { role_arn: { type: 'text', value: roleArn } },
                },
              ],
              isLoading: false,
            }
          : { data: undefined, isLoading: true }) as unknown as ReturnType<
          typeof useGetCloudConnectors
        >
    );
    const onUpdate = jest.fn();
    const saved = {
      ...policyWithRoleArnVar('role_arn'),
      cloud_connector_id: 'connector-1',
      vars: { role_arn: { type: 'text', value: roleArn } },
    } as NewPackagePolicy;

    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={saved}
        onUpdate={onUpdate}
        onPolicy={() => {}}
        isEditPage
      />
    );

    await waitFor(() => expect(mockSetupProps).toHaveBeenCalled());
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('changes nothing while its identity list is still loading (edit page)', async () => {
    // The setup's list can load a render before this one; until it has, a reported identity is
    // not known to be missing.
    jest.mocked(useGetCloudConnectors).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof useGetCloudConnectors>);
    const onUpdate = jest.fn();
    const saved = {
      ...policyWithRoleArnVar('role_arn'),
      cloud_connector_id: 'connector-1',
      vars: { role_arn: { type: 'text', value: roleArn } },
    } as NewPackagePolicy;

    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={saved}
        onUpdate={onUpdate}
        onPolicy={() => {}}
        isEditPage
      />
    );

    await waitFor(() => expect(mockSetupProps).toHaveBeenCalled());
    expect(onUpdate).not.toHaveBeenCalled();
  });

  describe('a saved identity missing from the loaded list (a later page, or filtered out)', () => {
    const otherIdentityOnly = () =>
      jest.mocked(useGetCloudConnectors).mockReturnValue({
        data: [{ id: 'connector-other', name: 'Other', cloudProvider: 'aws', vars: {} }],
        isLoading: false,
      } as unknown as ReturnType<typeof useGetCloudConnectors>);
    const saved = {
      ...policyWithRoleArnVar('role_arn'),
      cloud_connector_id: 'connector-1',
      vars: { role_arn: { type: 'text', value: roleArn } },
    } as NewPackagePolicy;

    it('keeps it when it is found by id', async () => {
      otherIdentityOnly();
      lookupAnswers({
        id: 'connector-1',
        name: 'First',
        cloudProvider: 'aws',
        vars: { role_arn: { type: 'text', value: roleArn } },
      });
      const onUpdate = jest.fn();

      render(
        <Host
          packageInfo={packageWithRoleArnVar('role_arn')}
          initialPolicy={saved}
          onUpdate={onUpdate}
          onPolicy={() => {}}
          isEditPage
        />
      );

      await waitFor(() => expect(mockSetupProps).toHaveBeenCalled());
      expect(jest.mocked(useGetCloudConnector)).toHaveBeenLastCalledWith('connector-1', {
        enabled: true,
      });
      expect(onUpdate).not.toHaveBeenCalled();
    });

    it('changes nothing while the lookup is pending', async () => {
      otherIdentityOnly();
      lookupAnswers(undefined);
      const onUpdate = jest.fn();

      render(
        <Host
          packageInfo={packageWithRoleArnVar('role_arn')}
          initialPolicy={saved}
          onUpdate={onUpdate}
          onPolicy={() => {}}
          isEditPage
        />
      );

      await waitFor(() => expect(mockSetupProps).toHaveBeenCalled());
      expect(onUpdate).not.toHaveBeenCalled();
    });

    it('detaches it when the lookup finds nothing', async () => {
      otherIdentityOnly();
      lookupAnswers(null);
      let latest: NewPackagePolicy | undefined;

      render(
        <Host
          packageInfo={packageWithRoleArnVar('role_arn')}
          initialPolicy={saved}
          onUpdate={jest.fn()}
          onPolicy={(policy) => {
            latest = policy;
          }}
          isEditPage
        />
      );

      await waitFor(() => expect(latest?.cloud_connector_id).toBeUndefined());
    });
  });

  it('detaches a saved identity that no longer exists, so Save stays blocked (edit page)', async () => {
    mockReportedConnectorId = 'deleted-connector';
    let latest: NewPackagePolicy | undefined;
    const saved = {
      ...policyWithRoleArnVar('role_arn'),
      cloud_connector_id: 'deleted-connector',
      vars: { role_arn: { type: 'text', value: roleArn } },
    } as NewPackagePolicy;

    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={saved}
        onUpdate={jest.fn()}
        onPolicy={(policy) => {
          latest = policy;
        }}
        isEditPage
      />
    );

    // No identity on the policy is what holds the edit page's Save (useIdentityFederationSaveGate).
    await waitFor(() => expect(latest?.cloud_connector_id).toBeUndefined());
  });

  it('changes nothing when the policy already carries the reported identity (edit page)', async () => {
    const onUpdate = jest.fn();
    const saved = {
      ...policyWithRoleArnVar('role_arn'),
      cloud_connector_id: 'connector-1',
      vars: { role_arn: { type: 'text', value: roleArn } },
    } as NewPackagePolicy;

    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={saved}
        onUpdate={onUpdate}
        onPolicy={() => {}}
        isEditPage
      />
    );

    await waitFor(() => expect(mockSetupProps).toHaveBeenCalled());
    expect(onUpdate).not.toHaveBeenCalled();
  });
});

describe('PackagePolicyAwsIdentityFederationSetup props', () => {
  beforeEach(() => {
    jest.mocked(useGetCloudConnectors).mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useGetCloudConnectors>);
  });

  it('passes the edit page flag and the package policy being edited to the shared setup', () => {
    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={policyWithRoleArnVar('role_arn')}
        onUpdate={jest.fn()}
        onPolicy={() => {}}
        isEditPage
        packagePolicyId="policy-1"
      />
    );

    expect(mockSetupProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ isEditPage: true, packagePolicyId: 'policy-1' })
    );
  });

  it('reports the package policy editor as the telemetry surface', () => {
    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={policyWithRoleArnVar('role_arn')}
        onUpdate={jest.fn()}
        onPolicy={() => {}}
      />
    );

    expect(mockSetupProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ telemetrySurface: 'package_policy_editor' })
    );
  });

  it('hands the launch the page holds, and its setter, to the setup', () => {
    const newIdentityLaunch = {
      integrationsKey: '[]',
      iac: { iac_key: 'sha256:launched' },
      connectorName: 'my-identity',
    };
    const onNewIdentityLaunchChange = jest.fn();
    render(
      <Host
        packageInfo={packageWithRoleArnVar('role_arn')}
        initialPolicy={policyWithRoleArnVar('role_arn')}
        onUpdate={jest.fn()}
        onPolicy={() => {}}
        newIdentityLaunch={newIdentityLaunch}
        onNewIdentityLaunchChange={onNewIdentityLaunchChange}
      />
    );

    expect(mockSetupProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ newIdentityLaunch, onNewIdentityLaunchChange })
    );
  });
});
