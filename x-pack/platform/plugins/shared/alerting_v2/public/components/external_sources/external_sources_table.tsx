/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiText } from '@elastic/eui';
import {
  ContentListTable,
  useContentListItems,
  useContentListPagination,
  type ContentListItem,
} from '@kbn/content-list';
import { i18n } from '@kbn/i18n';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';
import { useDeleteExternalSource } from '../../hooks/use_delete_external_source';
import {
  isExternalSourceContentListItem,
  type ExternalSourceListItem,
} from '../../lib/external_sources/external_source_list_item';
import { getExternalSourceWebhookUrl } from '../../lib/external_sources/get_external_source_webhook_url';
import { UserCapabilities } from '../../services/user_capabilities';
import { ExternalSourceFlyout } from '../external_source_form/external_source_flyout';
import { RuleKindBadge } from '../rule_details/rule_summary_header';
import { DeleteExternalSourceConfirmModal } from './delete_external_source_confirm_modal';
import { ExternalSourceActionsMenu } from './external_source_actions_menu';

const { Column } = ContentListTable;

const TYPE_LABELS: Readonly<Record<ExternalSourceType, string>> = {
  datadog: i18n.translate('xpack.alertingV2.externalSources.list.type.datadog', {
    defaultMessage: 'Datadog',
  }),
};

const TABLE_CAPTION = i18n.translate('xpack.alertingV2.externalSources.list.tableCaption', {
  defaultMessage: 'External sources',
});

const NAME_COLUMN_LABEL = i18n.translate('xpack.alertingV2.externalSources.list.column.name', {
  defaultMessage: 'Name',
});

const KIND_COLUMN_LABEL = i18n.translate('xpack.alertingV2.externalSources.list.column.kind', {
  defaultMessage: 'Kind',
});

const ACTIONS_COLUMN_LABEL = i18n.translate(
  'xpack.alertingV2.externalSources.list.column.actions',
  { defaultMessage: 'Actions' }
);

const NO_MATCHES_MESSAGE = i18n.translate('xpack.alertingV2.externalSources.list.noMatches', {
  defaultMessage: 'No external sources match your search.',
});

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

const NameCell = ({ source: { id, name, type } }: { source: ExternalSourceListItem }) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false}>
      <TypeIcon type={type} />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s">{name}</EuiText>
      <EuiText size="xs" color="subdued" data-test-subj={`externalSourceType-${id}`}>
        {TYPE_LABELS[type]}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const getSource = (item: ContentListItem): ExternalSourceListItem | undefined =>
  isExternalSourceContentListItem(item) ? item.source : undefined;

/**
 * Moves back to the last page when the page in view is past the end, e.g. after deleting the only
 * source on the last page. The Content List provider keeps the page index when the total shrinks.
 */
const useClampPageIndex = () => {
  const { pageIndex, pageCount, setPageIndex } = useContentListPagination();
  const { isFetching, error } = useContentListItems();

  useEffect(() => {
    if (isFetching || error || pageIndex === 0 || pageIndex < pageCount) {
      return;
    }
    setPageIndex(Math.max(pageCount - 1, 0));
  }, [isFetching, error, pageIndex, pageCount, setPageIndex]);
};

/** The current page of external sources. Renders under the page's `ContentListProvider`. */
export const ExternalSourcesTable = () => {
  useClampPageIndex();
  const { basePath } = useService(CoreStart('http'));
  const canWriteAlerts = useService(UserCapabilities).canWrite('alerts');
  const { mutate: deleteExternalSource, isLoading: isDeleting } = useDeleteExternalSource();
  const [sourceToEdit, setSourceToEdit] = useState<ExternalSourceListItem | null>(null);
  const [sourceToDelete, setSourceToDelete] = useState<ExternalSourceListItem | null>(null);
  const closeEditFlyout = useCallback(() => setSourceToEdit(null), []);

  const renderName = (item: ContentListItem) => {
    const source = getSource(item);
    return source ? <NameCell source={source} /> : null;
  };

  const renderKind = (item: ContentListItem) => {
    const source = getSource(item);
    return source ? <RuleKindBadge kind={source.kind} /> : null;
  };

  const renderActions = (item: ContentListItem) => {
    const source = getSource(item);
    if (!source) {
      return null;
    }
    const { id, type, connectorId } = source;
    return (
      <ExternalSourceActionsMenu
        sourceId={id}
        webhookUrl={getExternalSourceWebhookUrl({ basePath, type, connectorId }).url}
        onEdit={canWriteAlerts ? () => setSourceToEdit(source) : undefined}
        onDelete={canWriteAlerts ? () => setSourceToDelete(source) : undefined}
      />
    );
  };

  const confirmDelete = () => {
    if (!sourceToDelete) {
      return;
    }
    deleteExternalSource(sourceToDelete.id, { onSettled: () => setSourceToDelete(null) });
  };

  return (
    <>
      <ContentListTable
        title={TABLE_CAPTION}
        noItemsMessage={NO_MATCHES_MESSAGE}
        data-test-subj="externalSourcesTable"
      >
        <Column id="name" name={NAME_COLUMN_LABEL} render={renderName} />
        <Column id="kind" name={KIND_COLUMN_LABEL} width="120px" render={renderKind} />
        <Column id="actions" name={ACTIONS_COLUMN_LABEL} width="80px" render={renderActions} />
      </ContentListTable>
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
