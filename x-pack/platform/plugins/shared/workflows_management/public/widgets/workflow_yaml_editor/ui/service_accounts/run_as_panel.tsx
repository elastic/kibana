/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBetaBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiHorizontalRule,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { isEqual } from 'lodash';
import React, { useState } from 'react';
import { batch, useDispatch, useSelector } from 'react-redux-v7';
import { i18n } from '@kbn/i18n';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import type { RunAsPermissions } from '@kbn/workflows';
import { RunAsAccessSection } from './run_as_access_section';
import { RunAsModeSelector, type RunAsPickerMode } from './run_as_mode_selector';
import {
  selectIsSaveInProgress,
  selectIsYamlSynced,
  selectPendingAccess,
  selectWorkflow,
  selectYamlString,
} from '../../../../entities/workflows/store/workflow_detail/selectors';
import {
  setPendingAccess,
  setYamlString,
} from '../../../../entities/workflows/store/workflow_detail/slice';
import {
  canManageAccess,
  getAccessDefault,
  getPendingAccess,
} from '../../../../entities/workflows/store/workflow_detail/utils/run_as_access';
import { useKibana } from '../../../../hooks/use_kibana';
import { getWorkflowTemplateCreator } from '../../../../shared/lib/workflow_creator';
import { getWorkflowOwnerName } from '../../../../shared/ui/owner_access_callout';
import { getPickerPermissions, getRunAsDraft } from '../../lib/service_accounts/run_as_draft';

export const accessAndRunAsTitle = i18n.translate('workflows.accessAndRunAs.modalTitle', {
  defaultMessage: 'Access and Run as',
});

const canApplySelection = (
  mode: RunAsPickerMode | undefined,
  nextRunAs: string | undefined,
  changed: boolean,
  permissions?: RunAsPermissions
): boolean => {
  if (mode === 'service_account' && !nextRunAs) return false;
  return !changed || Boolean(mode && nextRunAs && permissions?.[mode].allowed);
};

/** Both entry points stage the same draft. Only the page Save persists it. */
export const RunAsPanel = ({
  onClose,
  editorYaml,
  onApplyYaml,
}: {
  onClose: () => void;
  editorYaml?: string;
  onApplyYaml?: (yaml: string) => void;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { security, securityUi, userProfile } = useKibana().services;
  const queryClient = useQueryClient();
  const dispatch = useDispatch();
  const workflow = useSelector(selectWorkflow);
  const yaml = useSelector(selectYamlString);
  const pending = useSelector(selectPendingAccess);
  const synced = useSelector(selectIsYamlSynced);
  const saving = useSelector(selectIsSaveInProgress);
  const [initial] = useState(() => {
    const source = editorYaml ?? yaml;
    const draft = getRunAsDraft(source);
    const ownerMode = draft.mode === 'owner';
    return {
      source,
      draft,
      workflow,
      access:
        pending?.ownerMode === ownerMode ? pending.value : getAccessDefault(workflow, ownerMode),
    };
  });
  const { draft } = initial;
  const [mode, setMode] = useState<RunAsPickerMode | undefined>(draft.mode);
  const [accountId, setAccountId] = useState(
    draft.mode === 'service_account' ? draft.runAs : undefined
  );
  const [creating, setCreating] = useState(false);
  const [access, setAccess] = useState(initial.access);
  const { data: creator } = useQuery({
    queryKey: ['workflows', 'newWorkflowCreator'],
    queryFn: () => getWorkflowTemplateCreator(security),
    enabled: !workflow,
    cacheTime: 0,
  });
  const { data: currentProfile, isError: profileError } = useQuery({
    enabled: canManageAccess(workflow),
    queryKey: ['workflowAccessCurrentProfile'],
    queryFn: () => userProfile.getCurrent<UserProfileWithAvatar['data']>({ dataPath: 'avatar' }),
  });
  const permissions = getPickerPermissions(
    workflow,
    draft.initiatorRestriction,
    security.serviceAccounts.isEnabled(),
    security.serviceAccounts.canCreate(),
    creator === 'owner'
  );
  const ownerMode = mode === 'owner';
  const ownerId =
    (ownerMode ? workflow?.run_as_owner?.profile_uid : undefined) ??
    workflow?.owner_id ??
    (access.access_mode === 'private' && (workflow || creator === 'owner')
      ? currentProfile?.uid
      : undefined);
  const nextRunAs = mode === 'service_account' ? accountId : mode;
  const modeChanged = nextRunAs !== draft.runAs;
  const changed = modeChanged || !isEqual(initial.access, access);
  const stale = yaml !== initial.source || workflow !== initial.workflow;
  const canApply =
    synced &&
    !stale &&
    !saving &&
    changed &&
    !draft.broken &&
    (!canManageAccess(workflow) || access.access_mode !== 'private' || Boolean(ownerId)) &&
    canApplySelection(mode, nextRunAs, modeChanged, permissions);

  const changeMode = (next: RunAsPickerMode) => {
    if ((next === 'owner') !== ownerMode) {
      setAccess(getAccessDefault(workflow, next === 'owner'));
    }
    setMode(next);
  };

  const apply = () => {
    if (!canApply) return;
    batch(() => {
      if (modeChanged && nextRunAs) {
        const nextYaml = draft.withRunAs(nextRunAs);
        onApplyYaml?.(nextYaml);
        dispatch(setYamlString(nextYaml));
      }
      dispatch(setPendingAccess(getPendingAccess(workflow, ownerMode, access)));
    });
    onClose();
  };

  if (creating) {
    return securityUi.components.getCreateServiceAccount({
      onClose: () => setCreating(false),
      onCreated: (account) => {
        void queryClient.invalidateQueries({ queryKey: ['workflows', 'serviceAccounts'] });
        setAccountId(account.id);
        setCreating(false);
      },
    });
  }

  const body =
    draft.broken || (synced && stale) ? (
      <KbnInfoCallout
        size="s"
        title={i18n.translate('workflows.accessAndRunAs.checkDraft', {
          defaultMessage:
            'Check the YAML for changes or syntax errors, then reopen Access and Run as.',
        })}
      />
    ) : (
      <>
        <RunAsModeSelector
          mode={mode}
          ownerName={getWorkflowOwnerName(workflow)}
          permissions={permissions}
          onChange={changeMode}
        />
        {mode === 'service_account' &&
          (permissions?.service_account.allowed ? (
            <div css={css({ display: 'flex', flexDirection: 'column', maxHeight: 320 })}>
              {securityUi.components.getServiceAccountPicker({
                selectedId: accountId,
                onSelect: (account) => setAccountId(account?.id),
                onCreate: () => setCreating(true),
              })}
            </div>
          ) : (
            <EuiText size="s">{accountId}</EuiText>
          ))}
        <EuiHorizontalRule margin="m" />
        <RunAsAccessSection
          workflow={workflow}
          ownerMode={ownerMode}
          currentProfile={currentProfile}
          profileError={profileError}
          ownerId={ownerId}
          value={access}
          onChange={setAccess}
        />
      </>
    );
  const actions = (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      <EuiText size="xs" color="subdued">
        {i18n.translate('workflows.accessAndRunAs.savedWithWorkflowNotice', {
          defaultMessage: 'Changes are saved when you save the workflow.',
        })}
      </EuiText>
      <EuiFlexGroup justifyContent="flexEnd" gutterSize="s" responsive={false} wrap>
        <EuiButtonEmpty onClick={onClose}>
          {i18n.translate('workflows.access.cancelButtonLabel', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          onClick={apply}
          isDisabled={!canApply}
          data-test-subj="workflowAccessAndRunAsApply"
        >
          {i18n.translate('workflows.accessAndRunAs.applyButtonLabel', { defaultMessage: 'Apply' })}
        </EuiButton>
      </EuiFlexGroup>
    </EuiFlexGroup>
  );
  if (editorYaml !== undefined) {
    return (
      <>
        {body}
        <EuiSpacer size="m" />
        {actions}
      </>
    );
  }
  return (
    <EuiModal
      onClose={onClose}
      aria-labelledby="workflowAccessAndRunAsTitle"
      maxWidth={euiTheme.breakpoint.s}
      css={css({ width: euiTheme.breakpoint.s })}
    >
      <EuiModalHeader>
        <EuiFlexGroup alignItems="center" gutterSize="m" wrap>
          <EuiModalHeaderTitle id="workflowAccessAndRunAsTitle">
            {accessAndRunAsTitle}
          </EuiModalHeaderTitle>
          <EuiBetaBadge
            size="s"
            color="hollow"
            label={i18n.translate('workflows.access.technicalPreviewLabel', {
              defaultMessage: 'Technical preview',
            })}
          />
        </EuiFlexGroup>
      </EuiModalHeader>
      <EuiModalBody>{body}</EuiModalBody>
      <EuiModalFooter>{actions}</EuiModalFooter>
    </EuiModal>
  );
};
