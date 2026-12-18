/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AWS_CLOUD_PROVIDER } from '../../../../../../../../common/types/models/cloud_connector';
import { getCloudConnectorOption } from '../../../../../../../../common/services/cloud_connectors';
import type {
  IacRenderedTemplate,
  IacTemplateLaunchedFor,
} from '../../../../../../../components/cloud_connector/components/iac_key_check';
import type {
  NewIdentityDraft,
  NewIdentityLaunch,
} from '../../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup';
import type {
  CloudProvider,
  NewPackagePolicy,
  PackageInfo,
  RegistryVarGroup,
} from '../../../../../types';
import type { VarGroupSelection } from '../../services/var_group_helpers';

import { persistPendingCloudConnectorIac } from '../../../../../../../hooks/use_request/pending_cloud_connector_iac';

import {
  getIdentityFederationIntegrations,
  toRecordedIacTemplate,
  type RecordedIacTemplate,
} from './recorded_iac_template';

interface UseIdentityFederationSaveGateParams {
  packageInfo: PackageInfo | undefined;
  packagePolicy: NewPackagePolicy;
  varGroups: RegistryVarGroup[] | undefined;
  varGroupSelections: VarGroupSelection;
  isAgentless: boolean;
  isDefineStepReplaced: boolean;
  /** Ignored on the edit page, which shows a saved identity whatever the release flag says. */
  disabledIdentityFederationProviders?: readonly CloudProvider[];
  isEditPage?: boolean;
  /**
   * Edit page: the policy as saved. An edit that keeps its identity and enabled inputs (a rename,
   * a namespace change) saves even when the identity's template is out of date.
   */
  savedPackagePolicy?: Pick<NewPackagePolicy, 'inputs' | 'cloud_connector_id'>;
}

/**
 * Host side of the shared AWS Identity Federation setup in the package policy editor: which provider it
 * renders for, the Save gate, and the stack-update template details written after the save.
 */
export const useIdentityFederationSaveGate = ({
  packageInfo,
  packagePolicy,
  varGroups,
  varGroupSelections,
  isAgentless,
  isDefineStepReplaced,
  disabledIdentityFederationProviders = [],
  isEditPage = false,
  savedPackagePolicy,
}: UseIdentityFederationSaveGateParams) => {
  const { provider: selectedProvider } = getCloudConnectorOption(varGroups, varGroupSelections);
  const identityFederationProvider =
    !isDefineStepReplaced &&
    isAgentless &&
    selectedProvider === AWS_CLOUD_PROVIDER &&
    (isEditPage || !disabledIdentityFederationProviders.includes(selectedProvider))
      ? selectedProvider
      : undefined;
  const [identityFederationReady, onIdentityFederationReadyChange] = useState(false);
  // Template details of a stack update the stack cannot report back wait here until the policy
  // saves (see recorded_iac_template): Save is then the one writer, as manual Create is for a
  // new identity. Only a render for the current identity and inputs is kept, and leaving that
  // selection drops it: a late render for another launch, or an update the user abandoned, is
  // never written by this page. An update launched with a callback record is handed to no page:
  // the stack's own report records the template on the identity, whether or not the edit is
  // saved, so the identity then grants what the stack grants even if no saved policy uses it yet.
  const integrationsKey =
    identityFederationProvider && packageInfo
      ? JSON.stringify(getIdentityFederationIntegrations(packageInfo.name, packagePolicy.inputs))
      : undefined;
  const identityFederationSelectionKey =
    integrationsKey !== undefined
      ? `${packagePolicy.cloud_connector_id}|${integrationsKey}`
      : undefined;
  const selectionKeyRef = useRef(identityFederationSelectionKey);
  selectionKeyRef.current = identityFederationSelectionKey;
  const [recordedIacTemplate, setRecordedIacTemplate] = useState<RecordedIacTemplate>();
  useEffect(() => {
    setRecordedIacTemplate(undefined);
  }, [identityFederationSelectionKey]);
  const onIacTemplateRecorded = useCallback(
    (iac: IacRenderedTemplate, launchedFor: IacTemplateLaunchedFor) => {
      const recorded = toRecordedIacTemplate(iac, launchedFor);
      const { cloudConnectorId: launchedId, integrationsKey: launchedKey } = recorded.expected;
      if (`${launchedId}|${launchedKey}` === selectionKeyRef.current) {
        setRecordedIacTemplate(recorded);
      }
    },
    []
  );
  // True while the setup waits on a launched stack: its template covers the inputs enabled at
  // Launch, so the host keeps the input and stream switches locked until the wait ends.
  const [isCallbackWaiting, onCallbackWaitingChange] = useState(false);
  // The last New Identity launch that has not made an identity. The setup remounts when the
  // inputs change, so it is held here; while the inputs differ from it, the setup asks for the
  // stack to be launched again.
  const [newIdentityLaunch, onNewIdentityLaunchChange] = useState<NewIdentityLaunch>();
  // What the user typed on New Identity, and the tab they were on, held across the same remount.
  const [newIdentityDraft, setNewIdentityDraft] = useState<NewIdentityDraft>();
  const onNewIdentityDraftChange = useCallback(
    (draft: NewIdentityDraft | undefined) => setNewIdentityDraft(draft),
    []
  );
  useEffect(() => {
    if (!identityFederationProvider) {
      onIdentityFederationReadyChange(false);
      onCallbackWaitingChange(false);
      onNewIdentityLaunchChange(undefined);
      setNewIdentityDraft(undefined);
    }
  }, [identityFederationProvider]);
  const isInputToggleLocked = !!identityFederationProvider && isCallbackWaiting;
  // On edit, an edit that keeps the saved identity and enabled inputs (a rename, a namespace
  // change) changes nothing the identity grants, so it saves even when the identity's template is
  // out of date; the check's callout stays as a notice.
  const savedSelectionKey =
    isEditPage && savedPackagePolicy && packageInfo
      ? `${savedPackagePolicy.cloud_connector_id}|${JSON.stringify(
          getIdentityFederationIntegrations(packageInfo.name, savedPackagePolicy.inputs)
        )}`
      : undefined;
  const isLoadedSelection =
    savedSelectionKey !== undefined && identityFederationSelectionKey === savedSelectionKey;
  // With no input enabled there is nothing for the identity's template to grant. On create that
  // blocks Save; on edit it pauses collection, as elsewhere in Fleet.
  const hasNoEnabledInputs = integrationsKey === '[]';
  // Save waits until the shared setup reports an identity ready (created, or selected with a
  // template covering the enabled inputs) and that identity is on the policy.
  const isIdentityFederationSaveBlocked =
    !!identityFederationProvider &&
    (!packagePolicy.cloud_connector_id ||
      (!identityFederationReady && !isLoadedSelection && !(isEditPage && hasNoEnabledInputs)) ||
      (!isEditPage && hasNoEnabledInputs));

  const cloudConnectorId = packagePolicy.cloud_connector_id;
  const persistRecordedIacTemplateAfterSave = useCallback(
    async (onError: (error: Error) => void) => {
      // Only a launched stack update is written here. An identity that now grants more than its
      // policies need (inputs turned off, another identity chosen) is left to the daily IaC check.
      if (integrationsKey === undefined || !cloudConnectorId || !recordedIacTemplate) return;
      // Writes the key, then re-checks the identity.
      await persistPendingCloudConnectorIac({
        cloudConnectorId,
        integrationsKey,
        guarded: recordedIacTemplate,
        onError,
      });
    },
    [integrationsKey, recordedIacTemplate, cloudConnectorId]
  );

  const identityFederation = useMemo(
    () =>
      identityFederationProvider && {
        provider: identityFederationProvider,
        onReadyChange: onIdentityFederationReadyChange,
        onIacTemplateRecorded,
        onCallbackWaitingChange,
        isCallbackWaiting: isInputToggleLocked,
        hasNoEnabledInputs,
        // Save is not held on the check for this selection, so a failed check is a notice.
        isIacUpdateOptional: isLoadedSelection,
        newIdentityLaunch,
        onNewIdentityLaunchChange,
        newIdentityDraft,
        onNewIdentityDraftChange,
      },
    [
      identityFederationProvider,
      onIacTemplateRecorded,
      isInputToggleLocked,
      hasNoEnabledInputs,
      isLoadedSelection,
      newIdentityLaunch,
      newIdentityDraft,
      onNewIdentityDraftChange,
    ]
  );

  return {
    identityFederationProvider,
    identityFederation: identityFederation || undefined,
    onIdentityFederationReadyChange,
    onIacTemplateRecorded,
    isIdentityFederationSaveBlocked,
    persistRecordedIacTemplateAfterSave,
    /** A launched stack update for the current identity and inputs waits for the save. */
    hasRecordedIacTemplate: recordedIacTemplate !== undefined,
    onCallbackWaitingChange,
    isInputToggleLocked,
    hasNoEnabledInputs,
    newIdentityLaunch,
    onNewIdentityLaunchChange,
    newIdentityDraft,
    onNewIdentityDraftChange,
  };
};
