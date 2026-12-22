/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toNewAgentlessPolicy } from '../../../../../../../common/services';
import { FLEET_ELASTIC_AGENT_PACKAGE, FLEET_SYSTEM_PACKAGE } from '../../../../../../../common';
import type { AgentVersionBlock } from '../../../../../../../common/types';
import { sendCreateAgentlessPolicy } from '../../../../../../hooks/use_request/agentless_policy';
import type { CloudConnectorIacPersistOptions } from '../../../../../../hooks/use_request/pending_cloud_connector_iac';
import {
  getAzureArmPropsFromPackagePolicy,
  getCloudFormationPropsFromPackagePolicy,
  getCloudShellUrlFromPackagePolicy,
} from '../../../../../../components/cloud_security_posture/services';
import type {
  AgentPolicy,
  CreatePackagePolicyRequest,
  NewAgentPolicy,
  NewPackagePolicy,
  PackageInfo,
  RegistryVarGroup,
} from '../../../../types';
import {
  getSysMonitoringPackageName,
  sendBulkInstallPackages,
  sendCreateAgentPolicy,
  sendCreatePackagePolicyForRq,
} from '../../../../hooks';
import { getAgentVersionBlockFromError, isVerificationError } from '../../../../services';
import { SelectedPolicyTab } from '../components/steps/step_select_hosts';
import type { PackagePolicyFormState, SavedPolicyResult } from '../types';

import { prepareInputPackagePolicyDataset } from './prepare_input_pkg_policy_dataset';

export async function createAgentPolicy({
  packagePolicy,
  newAgentPolicy,
  withSysMonitoring,
  isOtlpDataOutput = false,
}: {
  packagePolicy: NewPackagePolicy;
  newAgentPolicy: NewAgentPolicy;
  withSysMonitoring: boolean;
  isOtlpDataOutput?: boolean;
}): Promise<AgentPolicy> {
  // do not create agent policy with system monitoring if the package policy is already for the
  // system monitoring package (`system`, or the OTel host metrics package with an OTLP data output)
  const packagePolicyIsSysMonitoring =
    packagePolicy?.package?.name === getSysMonitoringPackageName(isOtlpDataOutput);
  const resp = await sendCreateAgentPolicy(newAgentPolicy, {
    withSysMonitoring: withSysMonitoring && !packagePolicyIsSysMonitoring,
  });
  if (resp.error) {
    throw resp.error;
  }
  if (!resp.data) {
    throw new Error('Invalid agent policy creation no data');
  }
  return resp.data.item;
}

export const createAgentPolicyIfNeeded = async ({
  selectedPolicyTab,
  withSysMonitoring,
  newAgentPolicy,
  packagePolicy,
  packageInfo,
  isOtlpDataOutput = false,
}: {
  selectedPolicyTab: SelectedPolicyTab;
  withSysMonitoring: boolean;
  newAgentPolicy: NewAgentPolicy;
  packagePolicy: NewPackagePolicy;
  packageInfo?: PackageInfo;
  /** With an OTLP data output, Fleet adds the OTel host metrics package instead of `system`. */
  isOtlpDataOutput?: boolean;
}): Promise<AgentPolicy | undefined> => {
  if (selectedPolicyTab === SelectedPolicyTab.NEW) {
    // Skip policy creation for agentless as it's done through the managed integrations API, which
    // also installs the integration. An agentless policy has no monitoring, so nothing needs
    // pre-installing either; doing it anyway made the save wait for the system and elastic_agent
    // installs.
    if (newAgentPolicy.supports_agentless) {
      return;
    }

    if ((withSysMonitoring || newAgentPolicy.monitoring_enabled?.length) ?? 0 > 0) {
      const packagesToPreinstall: Array<string | { name: string; version: string }> = [];
      // skip preinstall of input package, to be able to rollback when package policy creation fails
      if (packageInfo && packageInfo.type !== 'input') {
        packagesToPreinstall.push({ name: packageInfo.name, version: packageInfo.version });
      }
      // With an OTLP data output, agent policy creation installs the OTel host metrics package
      // instead of `system`, so there is nothing to preinstall for system monitoring
      if (withSysMonitoring && !isOtlpDataOutput) {
        packagesToPreinstall.push(FLEET_SYSTEM_PACKAGE);
      }
      if (newAgentPolicy.monitoring_enabled?.length ?? 0 > 0) {
        packagesToPreinstall.push(FLEET_ELASTIC_AGENT_PACKAGE);
      }

      if (packagesToPreinstall.length > 0) {
        await sendBulkInstallPackages([...new Set(packagesToPreinstall)]);
      }
    }

    return await createAgentPolicy({
      newAgentPolicy,
      packagePolicy,
      withSysMonitoring,
      isOtlpDataOutput,
    });
  }
};

export async function savePackagePolicy(
  pkgPolicy: CreatePackagePolicyRequest['body'],
  varGroups?: RegistryVarGroup[],
  packageInfo?: PackageInfo,
  // Optional: surfaces a failed template-details write after the save; see CloudConnectorIacPersistOptions.
  iacPersistOptions?: CloudConnectorIacPersistOptions
): Promise<SavedPolicyResult> {
  const { policy, forceCreateNeeded } = await prepareInputPackagePolicyDataset(pkgPolicy);

  // If agentless, use the managed integrations API
  if (policy.supports_agentless) {
    // Pass `packageInfo` so the create write applies the same template-aware input allow-check as the
    // edit read path (`agentlessPolicyToPackagePolicy`), keeping create → GET → form → PUT idempotent.
    const agentlessRequestBody = toNewAgentlessPolicy(
      pkgPolicy as NewPackagePolicy,
      varGroups,
      packageInfo
    );
    const { item } = await sendCreateAgentlessPolicy(agentlessRequestBody, iacPersistOptions);
    return { type: 'agentless', policy: item };
  }

  const { item } = await sendCreatePackagePolicyForRq(
    {
      ...policy,
      ...(forceCreateNeeded && { force: true }),
    },
    iacPersistOptions
  );

  return { type: 'packagePolicy', policy: item };
}

/** Cloud setup the user still has to run after the save to deploy agents. */
export type CloudSetup = 'azure_arm_template' | 'cloud_formation' | 'google_cloud_shell';

export interface CreatePackagePolicyParams {
  /** The package policy to create. Its `policy_ids` are used unless an agent policy is created. */
  packagePolicy: NewPackagePolicy;
  packageInfo?: PackageInfo;
  /** Create this agent policy first, and add the package policy to it. */
  newAgentPolicy?: {
    agentPolicy: NewAgentPolicy;
    withSysMonitoring: boolean;
    /** With an OTLP data output, Fleet adds the OTel host metrics package instead of `system`. */
    isOtlpDataOutput?: boolean;
  };
  /**
   * An agent policy created by an earlier attempt, for example when retrying with `force` after an
   * unverified package error. When set, no agent policy is created.
   */
  createdAgentPolicy?: AgentPolicy;
  /** Whether the package is set up agentless. Agentless installs are always forced. */
  isAgentlessPackage?: boolean;
  /** Defaults to `supports_agentless`; pass the hook's version to also check the agentless config. */
  isAgentlessAgentPolicy?: (agentPolicy: AgentPolicy | undefined) => boolean;
  force?: boolean;
  createDatasetTemplates?: boolean;
  acknowledgeAgentVersionIncompatibility?: boolean;
  iacPersistOptions?: CloudConnectorIacPersistOptions;
  /** Called once the agent policy is created, before the package policy is saved. */
  onAgentPolicyCreated?: (agentPolicy: AgentPolicy) => void;
}

export interface CreatePackagePolicyResult {
  savedPolicy: SavedPolicyResult;
  /** The agent policy created for this package policy, if any. */
  createdAgentPolicy?: AgentPolicy;
  /** Whether the saved policy runs agentless, so no agent has to be enrolled. */
  isAgentless: boolean;
  /** Cloud setup the user still has to run, for agent-based policies only. */
  cloudSetup?: CloudSetup;
}

export type CreatePackagePolicyErrorReason =
  /** The agent policy could not be created. Nothing was saved. */
  | 'agentPolicyCreateFailed'
  /** The package is unverified. Retry with `force` and `createdAgentPolicy` once the user agrees. */
  | 'unverifiedPackage'
  /** Some agents don't satisfy the package's agent version condition. */
  | 'agentVersionIncompatible'
  | 'packagePolicyCreateFailed';

export class CreatePackagePolicyError extends Error {
  public readonly reason: CreatePackagePolicyErrorReason;
  /** The error returned by the API. */
  public readonly cause: unknown;
  /** The agent policy created before the failure, to pass back as `createdAgentPolicy` on retry. */
  public readonly createdAgentPolicy?: AgentPolicy;
  public readonly agentVersionBlock?: AgentVersionBlock;

  constructor({
    reason,
    cause,
    createdAgentPolicy,
    agentVersionBlock,
  }: {
    reason: CreatePackagePolicyErrorReason;
    cause: unknown;
    createdAgentPolicy?: AgentPolicy;
    agentVersionBlock?: AgentVersionBlock;
  }) {
    super(cause instanceof Error ? cause.message : String((cause as any)?.message ?? cause));
    this.name = 'CreatePackagePolicyError';
    this.reason = reason;
    this.cause = cause;
    this.createdAgentPolicy = createdAgentPolicy;
    this.agentVersionBlock = agentVersionBlock;
  }
}

export const isCreatePackagePolicyError = (error: unknown): error is CreatePackagePolicyError =>
  error instanceof CreatePackagePolicyError;

export const getCloudSetup = (savedPolicy: SavedPolicyResult): CloudSetup | undefined => {
  // Cloud template helpers expect a PackagePolicy with array-based inputs;
  // agentless policies use simplified inputs and never carry these templates.
  if (savedPolicy.type !== 'packagePolicy') {
    return;
  }
  if (getAzureArmPropsFromPackagePolicy(savedPolicy.policy).templateUrl) {
    return 'azure_arm_template';
  }
  if (getCloudFormationPropsFromPackagePolicy(savedPolicy.policy).templateUrl) {
    return 'cloud_formation';
  }
  if (getCloudShellUrlFromPackagePolicy(savedPolicy.policy)) {
    return 'google_cloud_shell';
  }
};

const defaultIsAgentlessAgentPolicy = (agentPolicy: AgentPolicy | undefined) =>
  !!agentPolicy?.supports_agentless;

/**
 * Creates a package policy, and the agent policy it goes on when one is requested. It has no UI:
 * no form state, toasts or navigation, so it can be used outside the add integration page.
 * Failures are thrown as `CreatePackagePolicyError`.
 */
export async function createPackagePolicy({
  packagePolicy,
  packageInfo,
  newAgentPolicy,
  createdAgentPolicy: existingCreatedAgentPolicy,
  isAgentlessPackage = false,
  isAgentlessAgentPolicy = defaultIsAgentlessAgentPolicy,
  force = false,
  createDatasetTemplates,
  acknowledgeAgentVersionIncompatibility = false,
  iacPersistOptions,
  onAgentPolicyCreated,
}: CreatePackagePolicyParams): Promise<CreatePackagePolicyResult> {
  let createdAgentPolicy = existingCreatedAgentPolicy;
  if (!createdAgentPolicy && newAgentPolicy) {
    try {
      createdAgentPolicy = await createAgentPolicyIfNeeded({
        selectedPolicyTab: SelectedPolicyTab.NEW,
        newAgentPolicy: newAgentPolicy.agentPolicy,
        withSysMonitoring: newAgentPolicy.withSysMonitoring,
        isOtlpDataOutput: newAgentPolicy.isOtlpDataOutput,
        packagePolicy,
        packageInfo,
      });
    } catch (error) {
      throw new CreatePackagePolicyError({ reason: 'agentPolicyCreateFailed', cause: error });
    }
    if (createdAgentPolicy) {
      onAgentPolicyCreated?.(createdAgentPolicy);
    }
  }

  const forceInstall = force || isAgentlessAgentPolicy(createdAgentPolicy) || isAgentlessPackage;

  let savedPolicy: SavedPolicyResult;
  try {
    savedPolicy = await savePackagePolicy(
      {
        ...packagePolicy,
        policy_ids: createdAgentPolicy?.id ? [createdAgentPolicy.id] : packagePolicy.policy_ids,
        force: forceInstall,
        create_dataset_templates: createDatasetTemplates,
        ...(acknowledgeAgentVersionIncompatibility && {
          acknowledge_agent_version_incompatibility: true,
        }),
      },
      packageInfo?.var_groups,
      packageInfo,
      iacPersistOptions
    );
  } catch (error) {
    const agentVersionBlock = getAgentVersionBlockFromError(error);
    throw new CreatePackagePolicyError({
      reason: isVerificationError(error)
        ? 'unverifiedPackage'
        : agentVersionBlock
          ? 'agentVersionIncompatible'
          : 'packagePolicyCreateFailed',
      cause: error,
      createdAgentPolicy,
      agentVersionBlock,
    });
  }

  const isAgentless = createdAgentPolicy
    ? isAgentlessAgentPolicy(createdAgentPolicy)
    : savedPolicy.type === 'agentless';

  return {
    savedPolicy,
    createdAgentPolicy,
    isAgentless,
    cloudSetup: isAgentless ? undefined : getCloudSetup(savedPolicy),
  };
}

const CLOUD_SETUP_FORM_STATE: Record<CloudSetup, PackagePolicyFormState> = {
  azure_arm_template: 'SUBMITTED_AZURE_ARM_TEMPLATE',
  cloud_formation: 'SUBMITTED_CLOUD_FORMATION',
  google_cloud_shell: 'SUBMITTED_GOOGLE_CLOUD_SHELL',
};

/**
 * What the add integration page shows after a save: the form state that opens its post-save modal,
 * and whether it prompts the user to enroll agents (in which case it stays on the page).
 */
export function getPostSaveFormState({
  result,
  agentCount,
  hasSelectedAgentPolicies,
  hasFleetAddAgentsPrivileges,
}: {
  result: CreatePackagePolicyResult;
  /** Agents already enrolled in the selected agent policies. */
  agentCount: number;
  hasSelectedAgentPolicies: boolean;
  hasFleetAddAgentsPrivileges: boolean;
}): { formState?: PackagePolicyFormState; promptForAgentEnrollment: boolean } {
  const { createdAgentPolicy, isAgentless, cloudSetup } = result;
  if (!hasFleetAddAgentsPrivileges || isAgentless) {
    return { promptForAgentEnrollment: false };
  }

  const cloudSetupFormState = cloudSetup ? CLOUD_SETUP_FORM_STATE[cloudSetup] : undefined;
  const promptForAgentEnrollment =
    !!createdAgentPolicy || (hasSelectedAgentPolicies && !agentCount);
  if (promptForAgentEnrollment) {
    return {
      formState: cloudSetupFormState ?? 'SUBMITTED_NO_AGENTS',
      promptForAgentEnrollment,
    };
  }

  return {
    formState: agentCount ? 'SUBMITTED' : (cloudSetupFormState ?? 'SUBMITTED_NO_AGENTS'),
    promptForAgentEnrollment,
  };
}
