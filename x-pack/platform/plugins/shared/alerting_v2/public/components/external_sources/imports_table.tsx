/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useMemo, useState } from 'react';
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
import type { ImportListItem } from '../../hooks/use_fetch_imports';
import { buildImportWebhookUrl } from '../../lib/external_sources/build_import_webhook_url';
import { ImportActionsMenu } from './import_actions_menu';

const TYPE_LABELS: Readonly<Record<ExternalSourceType, string>> = {
  datadog: i18n.translate('xpack.alertingV2.imports.list.type.datadog', {
    defaultMessage: 'Datadog',
  }),
};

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

const getColumns = (
  getWebhookUrl: (item: ImportListItem) => string
): Array<EuiBasicTableColumn<ImportListItem>> => [
  {
    field: 'name',
    name: i18n.translate('xpack.alertingV2.imports.list.column.name', {
      defaultMessage: 'Name',
    }),
    sortable: true,
    render: (name: ImportListItem['name'], { id, type }: ImportListItem) => (
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <TypeIcon type={type} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">{name}</EuiText>
          <EuiText size="xs" color="subdued" data-test-subj={`importType-${id}`}>
            {TYPE_LABELS[type]}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
  },
  {
    name: i18n.translate('xpack.alertingV2.imports.list.column.actions', {
      defaultMessage: 'Actions',
    }),
    align: 'right',
    width: '8%',
    render: (item: ImportListItem) => (
      <ImportActionsMenu importId={item.id} webhookUrl={getWebhookUrl(item)} />
    ),
  },
];

const SEARCH_LABEL = i18n.translate('xpack.alertingV2.imports.list.searchPlaceholder', {
  defaultMessage: 'Search by name',
});

/** Case-insensitive match on the import name. */
export const filterImportsByName = (
  items: readonly ImportListItem[],
  searchText: string
): ImportListItem[] => {
  const needle = searchText.trim().toLowerCase();
  return needle === ''
    ? [...items]
    : items.filter(({ name }) => name.toLowerCase().includes(needle));
};

interface ImportsTableProps {
  items: ImportListItem[];
  isLoading: boolean;
  error?: Error | null;
}

/** The imports of the current space, searched by name, sorted and paged in the browser. */
export const ImportsTable = ({ items, isLoading, error }: ImportsTableProps) => {
  const { basePath } = useService(CoreStart('http'));
  const [searchText, setSearchText] = useState('');
  const columns = useMemo(
    () =>
      getColumns(({ type, connectorId }) =>
        buildImportWebhookUrl({ basePath, origin: window.location.origin, type, connectorId })
      ),
    [basePath]
  );
  const rows = useMemo(() => filterImportsByName(items, searchText), [items, searchText]);

  return (
    <>
      <EuiFieldSearch
        fullWidth
        incremental
        value={searchText}
        onChange={(event) => setSearchText(event.target.value)}
        placeholder={SEARCH_LABEL}
        aria-label={SEARCH_LABEL}
        data-test-subj="importsListSearch"
      />
      <EuiSpacer size="m" />
      <EuiInMemoryTable
        tableCaption={i18n.translate('xpack.alertingV2.imports.list.tableCaption', {
          defaultMessage: 'Alert imports',
        })}
        items={rows}
        itemId="id"
        columns={columns}
        sorting={{ sort: { field: 'name', direction: 'asc' } }}
        pagination={{ pageSizeOptions: [10, 25, 50], initialPageSize: 25 }}
        loading={isLoading}
        error={error?.message}
        noItemsMessage={
          searchText.trim() === ''
            ? i18n.translate('xpack.alertingV2.imports.list.noItems', {
                defaultMessage: 'No imports yet. Set up an import to start receiving alerts.',
              })
            : i18n.translate('xpack.alertingV2.imports.list.noMatches', {
                defaultMessage: 'No imports match your search.',
              })
        }
        data-test-subj="importsTable"
      />
    </>
  );
};
