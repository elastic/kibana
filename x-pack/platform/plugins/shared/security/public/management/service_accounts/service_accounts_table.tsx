/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CriteriaWithPagination,
  EuiBasicTableColumn,
  EuiSearchBarProps,
  EuiTableActionsColumnType,
} from '@elastic/eui';
import {
  EuiAvatar,
  EuiBadge,
  EuiBadgeGroup,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiPopover,
  EuiPopoverTitle,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useMemo, useState } from 'react';

import { i18n } from '@kbn/i18n';

import { getServiceAccountLabel } from '../../../common/service_accounts';
import type {
  ServiceAccountDirectoryCreator,
  ServiceAccountDirectoryEntry,
} from '../../service_accounts';

export type ServiceAccountTableItem = ServiceAccountDirectoryEntry;

export interface ServiceAccountsTableProps {
  isServerless: boolean;
  serviceAccounts: ServiceAccountTableItem[];
  hasMore: boolean;
  isLoadingMore: boolean;
  hasLoadMoreError: boolean;
  onLoadMore: () => void;
  /** Shows a delete action on each row when set. */
  onDeleteAccount?: (serviceAccount: ServiceAccountTableItem) => void;
  /** Shows a View link next to the workload count of each bound account when set. */
  onViewWorkloads?: (serviceAccount: ServiceAccountTableItem) => void;
}

const unavailableValue = (tabIndex?: number, dataTestSubj?: string) => (
  <EuiText color="subdued" size="s" tabIndex={tabIndex} data-test-subj={dataTestSubj}>
    &mdash;
  </EuiText>
);

const VISIBLE_ROLE_COUNT = 3;

const ServiceAccountRoles = ({ roles, name }: { roles: string[]; name: string }) => {
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const popoverTitleId = useGeneratedHtmlId({ prefix: 'serviceAccountRolesTitle' });

  if (roles.length === 0) {
    return unavailableValue();
  }

  const remainingRoleCount = roles.length - VISIBLE_ROLE_COUNT;

  return (
    <EuiBadgeGroup gutterSize="xs" data-test-subj="serviceAccountDisplayedRoles">
      {roles.slice(0, VISIBLE_ROLE_COUNT).map((role) => (
        <EuiBadge key={role} color="hollow" iconType="user">
          {role}
        </EuiBadge>
      ))}
      {remainingRoleCount > 0 && (
        <EuiPopover
          button={
            <EuiBadge
              onClick={() => setIsPopoverOpen((isOpen) => !isOpen)}
              onClickAriaLabel={i18n.translate(
                'xpack.security.management.serviceAccounts.table.showAllRolesAriaLabel',
                {
                  defaultMessage: 'Show all {count} roles for {name}',
                  values: { count: roles.length, name },
                }
              )}
              data-test-subj="serviceAccountMoreRoles"
            >
              {i18n.translate('xpack.security.management.serviceAccounts.table.moreRoles', {
                defaultMessage: '+{count} more',
                values: { count: remainingRoleCount },
              })}
            </EuiBadge>
          }
          isOpen={isPopoverOpen}
          closePopover={() => setIsPopoverOpen(false)}
          panelPaddingSize="s"
          aria-labelledby={popoverTitleId}
          data-test-subj="serviceAccountRolesPopover"
        >
          <EuiPopoverTitle id={popoverTitleId}>
            {i18n.translate('xpack.security.management.serviceAccounts.table.rolesPopoverTitle', {
              defaultMessage: 'Roles for {name}',
              values: { name },
            })}
          </EuiPopoverTitle>
          <EuiBadgeGroup
            gutterSize="xs"
            data-test-subj="serviceAccountAllRoles"
            role="region"
            aria-labelledby={popoverTitleId}
            tabIndex={0}
            css={{ maxWidth: '20rem', maxHeight: 'min(40vh, 20rem)', overflowY: 'auto' }}
          >
            {roles.map((role) => (
              <EuiBadge key={role} color="hollow" iconType="user">
                {role}
              </EuiBadge>
            ))}
          </EuiBadgeGroup>
        </EuiPopover>
      )}
    </EuiBadgeGroup>
  );
};

const getCreatorLabel = (creator?: ServiceAccountDirectoryCreator) => {
  if (!creator) {
    return i18n.translate('xpack.security.management.serviceAccounts.table.createdByUnavailable', {
      defaultMessage: 'Unknown',
    });
  }

  switch (creator.type) {
    case 'user':
      return creator.displayName ?? creator.username;
    case 'api_key': {
      const apiKeyLabel =
        creator.apiKeyName ??
        i18n.translate('xpack.security.management.serviceAccounts.table.createdByApiKey', {
          defaultMessage: 'API key {apiKeyId}',
          values: { apiKeyId: creator.apiKeyId },
        });
      if (!creator.displayName) {
        return apiKeyLabel;
      }
      return i18n.translate(
        'xpack.security.management.serviceAccounts.table.createdByApiKeyWithOwner',
        {
          defaultMessage: '{apiKeyLabel} ({ownerName})',
          values: { apiKeyLabel, ownerName: creator.displayName },
        }
      );
    }
    case 'service_account':
      return creator.displayName ?? creator.serviceAccountId;
  }
};

export const ServiceAccountsTable = ({
  isServerless,
  serviceAccounts,
  hasMore,
  isLoadingMore,
  hasLoadMoreError,
  onLoadMore,
  onDeleteAccount,
  onViewWorkloads,
}: ServiceAccountsTableProps) => {
  const [pageIndex, setPageIndex] = useState(0);
  const roleOptions = useMemo(
    () =>
      Array.from(new Set(serviceAccounts.flatMap(({ roles }) => roles)))
        .sort((first, second) => first.localeCompare(second))
        .map((role) => ({ value: role, name: role })),
    [serviceAccounts]
  );

  const search = useMemo<EuiSearchBarProps>(
    () => ({
      onChange: () => {
        setPageIndex(0);
        return true;
      },
      box: {
        incremental: true,
        placeholder: i18n.translate(
          'xpack.security.management.serviceAccounts.table.searchPlaceholder',
          { defaultMessage: 'Search service accounts' }
        ),
        'aria-label': i18n.translate(
          'xpack.security.management.serviceAccounts.table.searchAriaLabel',
          { defaultMessage: 'Search service accounts' }
        ),
        'data-test-subj': 'serviceAccountsSearch',
      },
      filters:
        roleOptions.length > 0
          ? [
              {
                type: 'field_value_selection',
                field: 'roles',
                name: i18n.translate('xpack.security.management.serviceAccounts.table.roleFilter', {
                  defaultMessage: 'Role',
                }),
                multiSelect: 'or',
                options: roleOptions,
              },
            ]
          : undefined,
    }),
    [roleOptions]
  );

  // A UIAM account has no name, so its one name column reads the full name.
  const nameField = isServerless ? 'fullName' : 'name';

  const columns = useMemo<Array<EuiBasicTableColumn<ServiceAccountTableItem>>>(
    () => [
      // Elasticsearch accounts have a full name and a name. A UIAM account has one name, which the
      // directory reports as its label.
      ...(isServerless
        ? []
        : [
            {
              field: 'fullName',
              name: i18n.translate(
                'xpack.security.management.serviceAccounts.table.fullNameColumn',
                { defaultMessage: 'Name' }
              ),
              sortable: true,
              render: (fullName?: string) => fullName || unavailableValue(),
            } satisfies EuiBasicTableColumn<ServiceAccountTableItem>,
          ]),
      {
        field: nameField,
        name: isServerless
          ? i18n.translate('xpack.security.management.serviceAccounts.table.nameColumn', {
              defaultMessage: 'Name',
            })
          : i18n.translate('xpack.security.management.serviceAccounts.table.idColumn', {
              defaultMessage: 'ID',
            }),
        sortable: true,
        render: (_name: string | undefined, serviceAccount: ServiceAccountTableItem) => {
          const label = isServerless
            ? getServiceAccountLabel(serviceAccount)
            : (serviceAccount.name ?? '');
          return serviceAccount.enabled ? (
            label
          ) : (
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
              <EuiFlexItem grow={false}>{label}</EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip
                  content={i18n.translate(
                    'xpack.security.management.serviceAccounts.table.disabledTooltip',
                    { defaultMessage: 'This account is disabled and cannot authenticate.' }
                  )}
                >
                  <EuiBadge tabIndex={0} data-test-subj="serviceAccountDisabledBadge">
                    {i18n.translate(
                      'xpack.security.management.serviceAccounts.table.disabledBadge',
                      { defaultMessage: 'Disabled' }
                    )}
                  </EuiBadge>
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
      {
        field: 'description',
        name: i18n.translate('xpack.security.management.serviceAccounts.table.descriptionColumn', {
          defaultMessage: 'Description',
        }),
        truncateText: true,
        render: (description?: string) => description || unavailableValue(),
      },
      {
        field: 'roles',
        name: i18n.translate('xpack.security.management.serviceAccounts.table.rolesColumn', {
          defaultMessage: 'Roles',
        }),
        sortable: ({ roles }) => [...roles].sort().join(','),
        render: (roles: string[], serviceAccount: ServiceAccountTableItem) => (
          <ServiceAccountRoles roles={roles} name={getServiceAccountLabel(serviceAccount)} />
        ),
      },
      {
        field: 'createdBy',
        name: i18n.translate('xpack.security.management.serviceAccounts.table.createdByColumn', {
          defaultMessage: 'Created by',
        }),
        sortable: ({ createdBy }) => getCreatorLabel(createdBy),
        render: (creator?: ServiceAccountDirectoryCreator) => {
          const label = getCreatorLabel(creator);
          return (
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiAvatar aria-hidden={true} name={label} size="s" />
              </EuiFlexItem>
              <EuiFlexItem>{label}</EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
      {
        field: 'workloadCount',
        name: i18n.translate('xpack.security.management.serviceAccounts.table.workloadsColumn', {
          defaultMessage: 'Workloads',
        }),
        render: (workloadCount: number | undefined, serviceAccount: ServiceAccountTableItem) => {
          if (workloadCount === undefined) {
            return (
              <EuiToolTip
                content={i18n.translate(
                  'xpack.security.management.serviceAccounts.table.workloadsCountFailed',
                  { defaultMessage: 'Unable to count the workloads bound to this account.' }
                )}
              >
                {unavailableValue(0, 'serviceAccountWorkloadCountUnavailable')}
              </EuiToolTip>
            );
          }

          if (workloadCount === 0) {
            return <span data-test-subj="serviceAccountWorkloadCount">{workloadCount}</span>;
          }

          return (
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiBadge color="primary" data-test-subj="serviceAccountWorkloadCount">
                  {workloadCount}
                </EuiBadge>
              </EuiFlexItem>
              {onViewWorkloads && (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="xs"
                    flush="both"
                    onClick={() => onViewWorkloads(serviceAccount)}
                    aria-label={i18n.translate(
                      'xpack.security.management.serviceAccounts.table.viewWorkloadsAriaLabel',
                      {
                        defaultMessage: 'View the workloads bound to {name}',
                        values: { name: getServiceAccountLabel(serviceAccount) },
                      }
                    )}
                    data-test-subj="serviceAccountViewWorkloads"
                  >
                    {i18n.translate(
                      'xpack.security.management.serviceAccounts.table.viewWorkloadsButton',
                      { defaultMessage: 'View' }
                    )}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          );
        },
      },
    ],
    [isServerless, nameField, onViewWorkloads]
  );

  const columnsWithActions = useMemo(() => {
    if (!onDeleteAccount) {
      return columns;
    }

    const actionsColumn: EuiTableActionsColumnType<ServiceAccountTableItem> = {
      name: i18n.translate('xpack.security.management.serviceAccounts.table.actionsColumn', {
        defaultMessage: 'Actions',
      }),
      actions: [
        {
          name: i18n.translate('xpack.security.management.serviceAccounts.table.deleteAction', {
            defaultMessage: 'Delete',
          }),
          description: i18n.translate(
            'xpack.security.management.serviceAccounts.table.deleteActionDescription',
            { defaultMessage: 'Delete this service account' }
          ),
          icon: 'trash',
          type: 'icon',
          color: 'danger',
          onClick: onDeleteAccount,
          'data-test-subj': 'serviceAccountsDeleteAction',
        },
      ],
    };
    return [...columns, actionsColumn];
  }, [columns, onDeleteAccount]);

  return (
    <>
      <EuiInMemoryTable
        itemId="id"
        tableCaption={i18n.translate(
          'xpack.security.management.serviceAccounts.table.tableCaption',
          {
            defaultMessage: 'Service accounts',
          }
        )}
        rowHeader={nameField}
        columns={columnsWithActions}
        items={serviceAccounts}
        pagination={{ pageIndex, initialPageSize: 10, pageSizeOptions: [10, 25, 50] }}
        onTableChange={({ page }: CriteriaWithPagination<ServiceAccountTableItem>) =>
          setPageIndex(page.index)
        }
        search={search}
        sorting={{ sort: { field: nameField, direction: 'asc' } }}
        data-test-subj="serviceAccountsTable"
      />
      {(hasMore || hasLoadMoreError) && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup alignItems="center" justifyContent="spaceBetween">
            <EuiFlexItem>
              <EuiText color={hasLoadMoreError ? 'danger' : 'subdued'} size="s">
                {hasLoadMoreError
                  ? i18n.translate(
                      'xpack.security.management.serviceAccounts.table.loadMoreError',
                      { defaultMessage: 'Unable to load more service accounts.' }
                    )
                  : i18n.translate(
                      'xpack.security.management.serviceAccounts.table.loadedAccountsNotice',
                      {
                        defaultMessage:
                          'Search and filters currently include {count, plural, one {# loaded account} other {# loaded accounts}}.',
                        values: { count: serviceAccounts.length },
                      }
                    )}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                onClick={onLoadMore}
                isLoading={isLoadingMore}
                data-test-subj="serviceAccountsLoadMore"
              >
                {hasLoadMoreError
                  ? i18n.translate(
                      'xpack.security.management.serviceAccounts.table.retryLoadMoreButton',
                      { defaultMessage: 'Try again' }
                    )
                  : i18n.translate(
                      'xpack.security.management.serviceAccounts.table.loadMoreButton',
                      { defaultMessage: 'Load more' }
                    )}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </>
  );
};
