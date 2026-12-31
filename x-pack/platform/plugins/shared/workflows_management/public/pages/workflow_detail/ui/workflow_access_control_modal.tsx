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
  EuiFlexItem,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import React, { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux-v7';
import { isHttpFetchError } from '@kbn/core-http-browser';
import type { AccessControlInput } from '@kbn/entity-access-control';
import { AccessControlForm } from '@kbn/entity-access-control-ui';
import { i18n } from '@kbn/i18n';
import { useDebouncedValue } from '@kbn/react-hooks';
import { useQuery } from '@kbn/react-query';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import type {
  WorkflowAccessControlRole,
  WorkflowAccessControlUpdateResponseDto,
  WorkflowDetailDto,
} from '@kbn/workflows';
import { setWorkflow } from '../../../entities/workflows/store/workflow_detail/slice';
import { isPersistedOwnerMode } from '../../../entities/workflows/store/workflow_detail/utils/run_as_access';
import { useKibana } from '../../../hooks/use_kibana';
import { OwnerAccessCallout } from '../../../shared/ui/owner_access_callout';

const roles = [
  {
    value: 'viewer',
    text: i18n.translate('workflows.access.viewerLabel', { defaultMessage: 'Viewer' }),
  },
  {
    value: 'executor',
    text: i18n.translate('workflows.access.executorLabel', { defaultMessage: 'Executor' }),
  },
  {
    value: 'editor',
    text: i18n.translate('workflows.access.editorLabel', { defaultMessage: 'Editor' }),
  },
] as const;

export const WorkflowAccessControlModal = ({
  workflow,
  onClose,
  onEditGranted,
}: {
  workflow: WorkflowDetailDto;
  onClose: () => void;
  onEditGranted?: () => void;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { http, userProfile } = useKibana().services;
  const dispatch = useDispatch();
  const [value, setValue] = useState<AccessControlInput<WorkflowAccessControlRole>>(
    workflow.access_control ?? { access_mode: 'public', entries: [] }
  );
  const {
    data: currentProfile,
    isError: isCurrentProfileError,
    isLoading: isCurrentProfileLoading,
  } = useQuery({
    queryKey: ['workflowAccessCurrentProfile'],
    queryFn: () => userProfile.getCurrent<UserProfileWithAvatar['data']>({ dataPath: 'avatar' }),
  });
  const ownerMode = isPersistedOwnerMode(workflow);
  const ownerId =
    (ownerMode ? workflow.run_as_owner?.profile_uid : undefined) ??
    workflow.owner_id ??
    (value.access_mode === 'private' && workflow.permissions?.manage
      ? currentProfile?.uid
      : undefined);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [isSaving, setIsSaving] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isInvalidAccess, setIsInvalidAccess] = useState(false);
  const { data: profiles = [] } = useQuery({
    queryKey: ['workflowAccessProfiles', workflow.id],
    queryFn: () =>
      http.get<UserProfileWithAvatar[]>(
        `/internal/workflows/${encodeURIComponent(workflow.id)}/access_control/_profiles`
      ),
  });
  const {
    data: suggestedProfiles = [],
    isFetching,
    isError: isSearchError,
  } = useQuery({
    queryKey: ['workflowAccessSuggestions', workflow.id, debouncedSearch],
    enabled: value.access_mode === 'private' && Boolean(workflow.permissions?.manage),
    queryFn: () =>
      userProfile.suggest<UserProfileWithAvatar['data']>(
        `/internal/workflows/${encodeURIComponent(workflow.id)}/_suggest_user_profiles`,
        { name: debouncedSearch, size: 20, dataPath: 'avatar' }
      ),
  });
  // Entries added in this session are not saved yet, so their profiles come from the suggestions.
  const [pickedProfiles, setPickedProfiles] = useState<UserProfileWithAvatar[]>([]);
  useEffect(() => {
    if (suggestedProfiles.length === 0) return;
    setPickedProfiles((previous) => [
      ...previous.filter(({ uid }) => !suggestedProfiles.some((profile) => profile.uid === uid)),
      ...suggestedProfiles,
    ]);
  }, [suggestedProfiles]);
  const save = async () => {
    setIsSaving(true);
    setHasError(false);
    setIsInvalidAccess(false);
    try {
      const savedAccess = await http.put<WorkflowAccessControlUpdateResponseDto>(
        `/internal/workflows/${encodeURIComponent(workflow.id)}/access_control`,
        { body: JSON.stringify(value) }
      );
      dispatch(setWorkflow({ ...workflow, ...savedAccess }));
      onClose();
      // The ACL response doesn't include the newly available Run as permissions.
      if (!workflow.permissions?.edit && savedAccess.permissions?.edit) onEditGranted?.();
    } catch (error) {
      setHasError(true);
      setIsInvalidAccess(isHttpFetchError(error) && error.response?.status === 400);
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <EuiModal
      onClose={onClose}
      aria-labelledby="workflowAccessTitle"
      maxWidth={euiTheme.breakpoint.s}
    >
      <EuiModalHeader>
        <EuiFlexGroup alignItems="center" gutterSize="m" wrap>
          <EuiFlexItem grow={false}>
            <EuiModalHeaderTitle id="workflowAccessTitle">
              {i18n.translate('workflows.access.modalTitle', { defaultMessage: 'Access control' })}
            </EuiModalHeaderTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBetaBadge
              label={i18n.translate('workflows.access.technicalPreviewLabel', {
                defaultMessage: 'Technical preview',
              })}
              size="s"
              color="hollow"
              tooltipContent={i18n.translate('workflows.access.technicalPreviewTooltip', {
                defaultMessage:
                  'Workflow access control is in technical preview and may change or be removed in a future release. It is not covered by the support SLA.',
              })}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiModalHeader>
      <EuiModalBody>
        {(hasError || isSearchError || isCurrentProfileError) && (
          <>
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={i18n.translate('workflows.access.saveErrorMessage', {
                defaultMessage: 'Could not update access or load users. Try again.',
              })}
              text={
                isInvalidAccess
                  ? i18n.translate('workflows.access.recipientPrivilegesError', {
                      defaultMessage:
                        'Selected users must have the Workflows privileges required for their access roles in this space.',
                    })
                  : undefined
              }
            />
            <EuiSpacer size="m" />
          </>
        )}
        {ownerMode && workflow.permissions?.manage && (
          <>
            <OwnerAccessCallout workflow={workflow} value={value} />
            <EuiSpacer size="m" />
          </>
        )}
        {!workflow.owner_id && value.access_mode === 'private' && workflow.permissions?.manage && (
          <>
            <KbnInfoCallout
              size="s"
              title={i18n.translate('workflows.access.claimOwnershipNotice', {
                defaultMessage: 'You will become the owner when you make this workflow private.',
              })}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <AccessControlForm
          value={value}
          onChange={setValue}
          ownerId={ownerId}
          currentUserId={currentProfile?.uid}
          canManage={!isCurrentProfileLoading && workflow.permissions?.manage}
          profiles={
            currentProfile
              ? [...profiles, ...pickedProfiles, currentProfile]
              : [...profiles, ...pickedProfiles]
          }
          suggestedProfiles={suggestedProfiles}
          onSearch={setSearch}
          roles={roles}
          isSearching={isFetching}
          isDisabled={isSaving}
          allowPublicEntries={false}
          privateDescription={i18n.translate('workflows.access.privateDescription', {
            defaultMessage:
              'Only the owner, selected users, and administrators can view this workflow. Administrators must add themselves to edit or run it.',
          })}
          publicDescription={i18n.translate('workflows.access.publicDescription', {
            defaultMessage:
              'Access is controlled by workflow permissions in this space. User-specific restrictions apply only when this workflow is private.',
          })}
        />
        {value.access_mode === 'private' && (
          <>
            <EuiSpacer size="m" />
            <EuiText size="xs">
              {i18n.translate('workflows.access.rolesDescription', {
                defaultMessage:
                  'Viewers can view. Executors can view and run. Editors can view, run, and edit. Feature privileges still apply.',
              })}
            </EuiText>
          </>
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onClose} isDisabled={isSaving}>
          {i18n.translate('workflows.access.cancelButtonLabel', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <EuiButton
          onClick={save}
          fill
          isLoading={isSaving}
          isDisabled={value.access_mode === 'private' && !ownerId}
          data-test-subj="workflowAccessSave"
        >
          {i18n.translate('workflows.access.saveButtonLabel', { defaultMessage: 'Save' })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};
