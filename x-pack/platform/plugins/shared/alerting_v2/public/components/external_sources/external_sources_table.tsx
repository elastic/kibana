/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useCallback, useMemo, useState } from 'react';
import {
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';
import { useDeleteExternalSource } from '../../hooks/use_delete_external_source';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import { getExternalSourceWebhookUrl } from '../../lib/external_sources/get_external_source_webhook_url';
import { UserCapabilities } from '../../services/user_capabilities';
import { ExternalSourceFlyout } from '../external_source_form/external_source_flyout';
import { EXTERNAL_SOURCE_TYPE_LABELS } from '../external_source_form/types';
import { DeleteExternalSourceConfirmModal } from './delete_external_source_confirm_modal';
import { ExternalSourceActionsMenu } from './external_source_actions_menu';
import { ExternalSourceTypeFilter } from './external_source_type_filter';

/** The icon of the connector type behind an external source type; a generic plug when it has none. */
const TypeIcon = ({ type }: { type: ExternalSourceType }) => {
  const icon = ConnectorIconsMap.get(EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type]);
  if (!icon) {
    return <EuiIcon type="plugs" size="m" aria-hidden="true" />;
  }

  return (
    <Suspense fallback={<EuiIcon type="empty" size="m" aria-hidden="true" />}>
      <EuiIcon type={icon} size="m" aria-hidden="true" />
    </Suspense>
  );
};

const getColumns = ({
  getWebhookUrl,
  onEdit,
  onDelete,
}: {
  getWebhookUrl: (item: ExternalSourceListItem) => string;
  /** Edit is offered only when this is set. */
  onEdit?: (item: ExternalSourceListItem) => void;
  /** Delete is offered only when this is set. */
  onDelete?: (item: ExternalSourceListItem) => void;
}): Array<EuiBasicTableColumn<ExternalSourceListItem>> => [
  {
    field: 'name',
    name: i18n.translate('xpack.alertingV2.externalSources.list.column.name', {
      defaultMessage: 'Name',
    }),
    sortable: true,
    render: (name: ExternalSourceListItem['name'], { id, type }: ExternalSourceListItem) => (
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <TypeIcon type={type} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">{name}</EuiText>
          <EuiText size="xs" color="subdued" data-test-subj={`externalSourceType-${id}`}>
            {EXTERNAL_SOURCE_TYPE_LABELS[type]}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
  },
  {
    name: i18n.translate('xpack.alertingV2.externalSources.list.column.actions', {
      defaultMessage: 'Actions',
    }),
    align: 'right',
    width: '8%',
    render: (item: ExternalSourceListItem) => (
      <ExternalSourceActionsMenu
        sourceId={item.id}
        webhookUrl={getWebhookUrl(item)}
        onEdit={onEdit ? () => onEdit(item) : undefined}
        onDelete={onDelete ? () => onDelete(item) : undefined}
      />
    ),
  },
];

const SEARCH_LABEL = i18n.translate('xpack.alertingV2.externalSources.list.searchPlaceholder', {
  defaultMessage: 'Search by name',
});

/** Case-insensitive match on the external source name. */
export const filterExternalSourcesByName = (
  items: readonly ExternalSourceListItem[],
  searchText: string
): ExternalSourceListItem[] => {
  const needle = searchText.trim().toLowerCase();
  return needle === ''
    ? [...items]
    : items.filter(({ name }) => name.toLowerCase().includes(needle));
};

/** Keeps the external sources of one of the given types; every source when no type is given. */
export const filterExternalSourcesByType = (
  items: readonly ExternalSourceListItem[],
  types: readonly ExternalSourceType[]
): ExternalSourceListItem[] =>
  types.length === 0 ? [...items] : items.filter(({ type }) => types.includes(type));

/** Keeps the external sources whose name matches the search text and whose type is selected. */
export const filterExternalSources = (
  items: readonly ExternalSourceListItem[],
  { searchText, types }: { searchText: string; types: readonly ExternalSourceType[] }
): ExternalSourceListItem[] =>
  filterExternalSourcesByType(filterExternalSourcesByName(items, searchText), types);

interface ExternalSourcesTableProps {
  items: ExternalSourceListItem[];
  isLoading: boolean;
  error?: Error | null;
}

/** The external sources of the current space, searched by name, filtered by type, sorted and paged in the browser. */
export const ExternalSourcesTable = ({ items, isLoading, error }: ExternalSourcesTableProps) => {
  const { basePath } = useService(CoreStart('http'));
  const canWriteAlerts = useService(UserCapabilities).canWrite('alerts');
  const { mutate: deleteExternalSource, isLoading: isDeleting } = useDeleteExternalSource();
  const [searchText, setSearchText] = useState('');
  const [selectedTypes, setSelectedTypes] = useState<ExternalSourceType[]>([]);
  const [sourceToEdit, setSourceToEdit] = useState<ExternalSourceListItem | null>(null);
  const [sourceToDelete, setSourceToDelete] = useState<ExternalSourceListItem | null>(null);
  const columns = useMemo(
    () =>
      getColumns({
        getWebhookUrl: ({ type, connectorId }) =>
          getExternalSourceWebhookUrl({ basePath, type, connectorId }).url,
        onEdit: canWriteAlerts ? setSourceToEdit : undefined,
        onDelete: canWriteAlerts ? setSourceToDelete : undefined,
      }),
    [basePath, canWriteAlerts]
  );
  const closeEditFlyout = useCallback(() => setSourceToEdit(null), []);
  const rows = useMemo(
    () => filterExternalSources(items, { searchText, types: selectedTypes }),
    [items, searchText, selectedTypes]
  );
  const isFiltering = searchText.trim() !== '' || selectedTypes.length > 0;

  const confirmDelete = () => {
    if (!sourceToDelete) {
      return;
    }
    deleteExternalSource(sourceToDelete.id, { onSettled: () => setSourceToDelete(null) });
  };

  return (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiFieldSearch
            fullWidth
            incremental
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder={SEARCH_LABEL}
            aria-label={SEARCH_LABEL}
            data-test-subj="externalSourcesListSearch"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <ExternalSourceTypeFilter selectedTypes={selectedTypes} onChange={setSelectedTypes} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <EuiInMemoryTable
        tableCaption={i18n.translate('xpack.alertingV2.externalSources.list.tableCaption', {
          defaultMessage: 'External sources',
        })}
        items={rows}
        itemId="id"
        columns={columns}
        sorting={{ sort: { field: 'name', direction: 'asc' } }}
        pagination={{ pageSizeOptions: [10, 25, 50], initialPageSize: 25 }}
        loading={isLoading}
        error={error?.message}
        noItemsMessage={
          isFiltering
            ? i18n.translate('xpack.alertingV2.externalSources.list.noMatches', {
                defaultMessage: 'No external sources match your search.',
              })
            : i18n.translate('xpack.alertingV2.externalSources.list.noItems', {
                defaultMessage:
                  'No external sources yet. Add an external source to start receiving alerts.',
              })
        }
        data-test-subj="externalSourcesTable"
      />
      {sourceToEdit && (
        <ExternalSourceFlyout
          source={sourceToEdit}
          onClose={closeEditFlyout}
          onDone={closeEditFlyout}
        />
      )}
      {sourceToDelete && (
        <DeleteExternalSourceConfirmModal
          sourceName={sourceToDelete.name}
          onCancel={() => setSourceToDelete(null)}
          onConfirm={confirmDelete}
          isLoading={isDeleting}
        />
      )}
    </>
  );
};
