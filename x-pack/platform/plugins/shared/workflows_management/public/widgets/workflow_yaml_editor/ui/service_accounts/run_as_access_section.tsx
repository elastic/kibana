/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import React, { useEffect, useState } from 'react';
import { AccessControlForm } from '@kbn/entity-access-control-ui';
import { i18n } from '@kbn/i18n';
import { useDebouncedValue } from '@kbn/react-hooks';
import { useQuery } from '@kbn/react-query';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import type { WorkflowDetailDto } from '@kbn/workflows';
import {
  canManageAccess,
  type WorkflowAccessInput,
} from '../../../../entities/workflows/store/workflow_detail/utils/run_as_access';
import { useKibana } from '../../../../hooks/use_kibana';
import { OwnerAccessCallout } from '../../../../shared/ui/owner_access_callout';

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

interface AccessProps {
  workflow?: WorkflowDetailDto;
  ownerMode: boolean;
  value: WorkflowAccessInput;
  onChange: (next: WorkflowAccessInput) => void;
}

const WorkflowAccessForm = ({ workflow, ownerMode, value, onChange }: AccessProps) => {
  const { http, userProfile } = useKibana().services;
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [pickedProfiles, setPickedProfiles] = useState<UserProfileWithAvatar[]>([]);
  const { data: currentProfile, isError: profileError } = useQuery({
    queryKey: ['workflowAccessCurrentProfile'],
    queryFn: () => userProfile.getCurrent<UserProfileWithAvatar['data']>({ dataPath: 'avatar' }),
  });
  const { data: profiles = [], isError: profilesError } = useQuery({
    queryKey: ['workflowAccessProfiles', workflow?.id, workflow?.lastUpdatedAt],
    enabled: Boolean(workflow),
    queryFn: () =>
      workflow
        ? http.get<UserProfileWithAvatar[]>(
            `/internal/workflows/${encodeURIComponent(workflow.id)}/access_control/_profiles`
          )
        : [],
  });
  const {
    data: suggestedProfiles = [],
    isFetching,
    isError: searchError,
  } = useQuery({
    queryKey: ['workflowAccessSuggestions', workflow?.id, debouncedSearch],
    enabled: value.access_mode === 'private',
    queryFn: () =>
      userProfile.suggest<UserProfileWithAvatar['data']>(
        workflow
          ? `/internal/workflows/${encodeURIComponent(workflow.id)}/_suggest_user_profiles`
          : '/internal/workflows/_suggest_user_profiles',
        { name: debouncedSearch, size: 20, dataPath: 'avatar' }
      ),
  });
  useEffect(() => {
    if (!suggestedProfiles.length) return;
    setPickedProfiles((previous) => [
      ...previous.filter(({ uid }) => !suggestedProfiles.some((profile) => profile.uid === uid)),
      ...suggestedProfiles,
    ]);
  }, [suggestedProfiles]);

  const ownerId =
    ownerMode && workflow
      ? workflow.run_as_owner?.profile_uid
      : (workflow?.owner_id ?? (value.access_mode === 'private' ? currentProfile?.uid : undefined));
  return (
    <>
      {(profileError || profilesError || searchError) && (
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={i18n.translate('workflows.accessAndRunAs.loadUsersErrorMessage', {
            defaultMessage: 'Could not load users. Try again.',
          })}
        />
      )}
      <AccessControlForm
        value={value}
        onChange={(next) =>
          onChange(!workflow && next.access_mode === 'public' ? { ...next, entries: [] } : next)
        }
        ownerId={ownerId}
        currentUserId={currentProfile?.uid}
        canManage={Boolean(currentProfile)}
        profiles={
          currentProfile
            ? [...profiles, ...pickedProfiles, currentProfile]
            : [...profiles, ...pickedProfiles]
        }
        suggestedProfiles={suggestedProfiles}
        onSearch={setSearch}
        roles={roles}
        isSearching={isFetching}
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
        <EuiText size="xs">
          {i18n.translate('workflows.access.rolesDescription', {
            defaultMessage:
              'Viewers can view. Executors can view and run. Editors can view, run, and edit. Feature privileges still apply.',
          })}
        </EuiText>
      )}
    </>
  );
};

export const RunAsAccessSection = (props: AccessProps): React.ReactElement => {
  const { workflow, ownerMode, value } = props;
  return (
    <div data-test-subj="runAsAccessSection">
      <EuiTitle size="xxxs">
        <h3>
          {i18n.translate('workflows.editor.runAs.accessTitle', {
            defaultMessage: 'Who has access',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {!canManageAccess(workflow) ? (
        <EuiText size="xs" color="subdued">
          {i18n.translate('workflows.editor.runAs.accessHidden', {
            defaultMessage: 'Only users who can manage access can see and change who has access.',
          })}
        </EuiText>
      ) : (
        <>
          {ownerMode && (
            <>
              <OwnerAccessCallout workflow={workflow} value={value} />
              <EuiSpacer size="s" />
            </>
          )}
          <WorkflowAccessForm {...props} />
        </>
      )}
    </div>
  );
};
