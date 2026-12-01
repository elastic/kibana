/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import React, { useMemo } from 'react';
import { useUserProfiles } from '@kbn/content-management-user-profiles';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import type { SecretMetadata } from '@kbn/secrets';
import { UserAvatar, getUserDisplayName } from '@kbn/user-profile-components';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';

interface AuthorCellProps {
  /** `null` when the author had no profile, such as an API key. */
  profileId: string | null;
  profiles: ReadonlyMap<string, UserProfileWithAvatar>;
}

const AuthorCell = ({ profileId, profiles }: AuthorCellProps) => {
  if (profileId === null) {
    return <EuiText size="s">{'—'}</EuiText>;
  }
  const profile = profiles.get(profileId);
  if (!profile) {
    return (
      <EuiText size="s" color="subdued">
        {i18n.translate('xpack.secretsUi.table.unknownUser', { defaultMessage: 'Unknown user' })}
      </EuiText>
    );
  }
  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      <EuiFlexItem grow={false}>
        <UserAvatar user={profile.user} avatar={profile.data.avatar} size="s" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s">{getUserDisplayName(profile.user)}</EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

interface SecretsTableProps {
  secrets: SecretMetadata[];
  onCreate: () => void;
  onEdit: (secret: SecretMetadata) => void;
  onDelete: (secret: SecretMetadata) => void;
}

export const SecretsTable = ({ secrets, onCreate, onEdit, onDelete }: SecretsTableProps) => {
  const profileIds = useMemo(
    // Sorted, so that the same authors always give the same query key, whatever the list order.
    () =>
      [
        ...new Set(
          secrets.flatMap(({ createdBy, updatedBy }) =>
            [createdBy, updatedBy].filter((profileId) => profileId !== null)
          )
        ),
      ].sort(),
    [secrets]
  );
  const { data: profilesList } = useUserProfiles(profileIds, { enabled: profileIds.length > 0 });
  const profiles = useMemo(
    () => new Map((profilesList ?? []).map((profile) => [profile.uid, profile])),
    [profilesList]
  );

  const columns: Array<EuiBasicTableColumn<SecretMetadata>> = [
    {
      field: 'name',
      name: i18n.translate('xpack.secretsUi.table.nameColumn', { defaultMessage: 'Name' }),
      sortable: true,
    },
    {
      name: i18n.translate('xpack.secretsUi.table.descriptionColumn', {
        defaultMessage: 'Description',
      }),
      truncateText: { lines: 2 },
      render: ({ description }: SecretMetadata) => description,
    },
    {
      name: i18n.translate('xpack.secretsUi.table.createdByColumn', {
        defaultMessage: 'Created by',
      }),
      render: ({ createdBy }: SecretMetadata) => (
        <AuthorCell profileId={createdBy} profiles={profiles} />
      ),
    },
    {
      name: i18n.translate('xpack.secretsUi.table.updatedByColumn', {
        defaultMessage: 'Updated by',
      }),
      render: ({ updatedBy }: SecretMetadata) => (
        <AuthorCell profileId={updatedBy} profiles={profiles} />
      ),
    },
    {
      name: i18n.translate('xpack.secretsUi.table.updatedAtColumn', {
        defaultMessage: 'Updated',
      }),
      sortable: ({ updatedAt }: SecretMetadata) => updatedAt,
      render: ({ updatedAt }: SecretMetadata) => (
        <EuiToolTip content={new Date(updatedAt).toLocaleString()}>
          <EuiText size="s" tabIndex={0}>
            <FormattedRelative value={updatedAt} />
          </EuiText>
        </EuiToolTip>
      ),
    },
    {
      name: i18n.translate('xpack.secretsUi.table.actionsColumn', { defaultMessage: 'Actions' }),
      actions: [
        {
          name: i18n.translate('xpack.secretsUi.table.editAction', { defaultMessage: 'Edit' }),
          description: i18n.translate('xpack.secretsUi.table.editActionDescription', {
            defaultMessage: 'Edit the value or the description',
          }),
          icon: 'pencil',
          type: 'icon',
          isPrimary: true,
          onClick: onEdit,
          'data-test-subj': 'secretEditAction',
        },
        {
          name: i18n.translate('xpack.secretsUi.table.deleteAction', { defaultMessage: 'Delete' }),
          description: i18n.translate('xpack.secretsUi.table.deleteActionDescription', {
            defaultMessage: 'Delete the secret',
          }),
          icon: 'trash',
          color: 'danger',
          type: 'icon',
          isPrimary: true,
          onClick: onDelete,
          'data-test-subj': 'secretDeleteAction',
        },
      ],
    },
  ];

  return (
    <EuiInMemoryTable<SecretMetadata>
      items={secrets}
      columns={columns}
      search={{
        box: {
          incremental: true,
          placeholder: i18n.translate('xpack.secretsUi.table.searchPlaceholder', {
            defaultMessage: 'Search by name',
          }),
          'data-test-subj': 'secretsSearch',
        },
        toolsRight: (
          <EuiButton iconType="plusCircle" onClick={onCreate} data-test-subj="secretCreateButton">
            {i18n.translate('xpack.secretsUi.table.createButton', {
              defaultMessage: 'Create secret',
            })}
          </EuiButton>
        ),
      }}
      // Without this, the search also matches the profile ids and the dates.
      executeQueryOptions={{ defaultFields: ['name', 'description'] }}
      sorting={{ sort: { field: 'name', direction: 'asc' } }}
      pagination={{ initialPageSize: 20, pageSizeOptions: [20, 50, 100] }}
      tableCaption={i18n.translate('xpack.secretsUi.table.caption', {
        defaultMessage: 'Secrets',
      })}
      data-test-subj="secretsTable"
    />
  );
};
