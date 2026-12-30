/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EuiEmptyPrompt, EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { AppHeaderMenu } from '@kbn/app-header';
import {
  ContentList,
  ContentListFooter,
  ContentListProvider,
  ContentListToolbar,
  type ContentListFeatures,
} from '@kbn/content-list';
import { i18n } from '@kbn/i18n';
import { experimentalBadge } from '../../components/experimental_badge';
import { ExternalSourceFlyout } from '../../components/external_source_form/external_source_flyout';
import { ExternalSourcesTable } from '../../components/external_sources/external_sources_table';
import { EXTERNAL_SOURCES_CONTENT_LIST_ID } from '../../constants';
import {
  ALERTS_PRIVILEGE_LABEL,
  CONNECTORS_PRIVILEGE_LABEL,
  useCanCreateExternalSource,
  type ExternalSourceCreatePrivileges,
} from '../../hooks/use_can_create_external_source';
import { useFetchExternalSourceTypes } from '../../hooks/use_fetch_external_source_types';
import { hasAvailableExternalSourceType } from '../../lib/external_sources/get_available_external_source_types';
import { useExternalSourcesDataSource } from './external_sources_data_source';

const EXTERNAL_SOURCES_PAGE_TITLE = i18n.translate('xpack.alertingV2.externalSources.pageTitle', {
  defaultMessage: 'External sources',
});

const EXTERNAL_SOURCES_FEATURES: ContentListFeatures = {
  sorting: {
    initialSort: { field: 'name', direction: 'asc' },
    fields: [
      {
        field: 'name',
        name: i18n.translate('xpack.alertingV2.externalSources.list.sort.name', {
          defaultMessage: 'Name',
        }),
      },
    ],
  },
  pagination: { initialPageSize: 25 },
  search: true,
  selection: false,
};

const EXTERNAL_SOURCES_LABELS = {
  entity: i18n.translate('xpack.alertingV2.externalSources.list.entity', {
    defaultMessage: 'external source',
  }),
  entityPlural: i18n.translate('xpack.alertingV2.externalSources.list.entityPlural', {
    defaultMessage: 'external sources',
  }),
  searchPlaceholder: i18n.translate('xpack.alertingV2.externalSources.list.searchPlaceholder', {
    defaultMessage: 'Search sources',
  }),
};

const EMPTY_STATE = (
  <EuiEmptyPrompt
    data-test-subj="externalSourcesEmptyPrompt"
    iconType="plugs"
    body={
      <p>
        {i18n.translate('xpack.alertingV2.externalSources.list.noItems', {
          defaultMessage:
            'No external sources yet. Add an external source to start receiving alerts.',
        })}
      </p>
    }
  />
);

const getMissingPrivilegesTooltip = ({
  canWriteAlerts,
  canCreateConnectors,
}: ExternalSourceCreatePrivileges): string | undefined => {
  const missingPrivileges = [
    ...(canWriteAlerts ? [] : [ALERTS_PRIVILEGE_LABEL]),
    ...(canCreateConnectors ? [] : [CONNECTORS_PRIVILEGE_LABEL]),
  ];
  if (missingPrivileges.length === 0) {
    return undefined;
  }
  return i18n.translate('xpack.alertingV2.externalSources.connectSourceMissingPrivilegesContent', {
    defaultMessage:
      'External sources use connectors to receive events from 3rd party platforms and write alerts. Ask your administrator for: {privileges}',
    values: {
      privileges: new Intl.ListFormat(i18n.getLocale(), { type: 'unit' }).format(missingPrivileges),
    },
  });
};

const CONNECT_SOURCE_UNAVAILABLE_TITLE = i18n.translate(
  'xpack.alertingV2.externalSources.connectSourceUnavailableTitle',
  { defaultMessage: 'No external source type is available' }
);

const CONNECT_SOURCE_UNAVAILABLE_TOOLTIP = i18n.translate(
  'xpack.alertingV2.externalSources.connectSourceUnavailableTooltip',
  { defaultMessage: 'None of the external source types can be created on this cluster.' }
);

const getExternalSourcesMenu = ({
  onConnect,
  missingPrivilegesTooltip,
  hasAvailableType,
}: {
  onConnect: () => void;
  missingPrivilegesTooltip: string | undefined;
  hasAvailableType: boolean;
}): AppHeaderMenu => ({
  primaryActionItem: {
    id: 'connectExternalSource',
    label: i18n.translate('xpack.alertingV2.externalSources.connectSourceButton', {
      defaultMessage: 'Connect source',
    }),
    iconType: 'plusCircle',
    run: onConnect,
    testId: 'connectExternalSourceButton',
    ...(missingPrivilegesTooltip
      ? {
          disableButton: true,
          tooltipTitle: i18n.translate(
            'xpack.alertingV2.externalSources.connectSourceMissingPrivilegesTitle',
            { defaultMessage: 'You need more privileges to connect a source' }
          ),
          tooltipContent: missingPrivilegesTooltip,
        }
      : !hasAvailableType
        ? {
            disableButton: true,
            tooltipTitle: CONNECT_SOURCE_UNAVAILABLE_TITLE,
            tooltipContent: CONNECT_SOURCE_UNAVAILABLE_TOOLTIP,
          }
        : {}),
  },
});

/** Lists the external sources of the current space and opens the flyout that connects a new one. */
export const ExternalSourcesPage = () => {
  const dataSource = useExternalSourcesDataSource();
  const { data: typeAvailability } = useFetchExternalSourceTypes();
  const { canWriteAlerts, canCreateConnectors } = useCanCreateExternalSource();
  const hasAvailableType = hasAvailableExternalSourceType(typeAvailability);
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);

  const openFlyout = useCallback(() => setIsFlyoutOpen(true), []);
  const closeFlyout = useCallback(() => setIsFlyoutOpen(false), []);

  const menu = useMemo(
    () =>
      getExternalSourcesMenu({
        onConnect: openFlyout,
        missingPrivilegesTooltip: getMissingPrivilegesTooltip({
          canWriteAlerts,
          canCreateConnectors,
        }),
        hasAvailableType,
      }),
    [openFlyout, canWriteAlerts, canCreateConnectors, hasAvailableType]
  );

  return (
    <div data-test-subj="alertingV2ExternalSourcesPage">
      <AppHeader
        title={EXTERNAL_SOURCES_PAGE_TITLE}
        badges={[experimentalBadge]}
        spacing="bleed"
        menu={menu}
      />
      <EuiSpacer size="m" />
      <ContentListProvider
        id={EXTERNAL_SOURCES_CONTENT_LIST_ID}
        queryKeyScope={EXTERNAL_SOURCES_CONTENT_LIST_ID}
        labels={EXTERNAL_SOURCES_LABELS}
        dataSource={dataSource}
        features={EXTERNAL_SOURCES_FEATURES}
      >
        <ContentList emptyState={EMPTY_STATE} data-test-subj="externalSourcesList">
          <ContentListToolbar />
          <ExternalSourcesTable />
          <ContentListFooter />
        </ContentList>
      </ContentListProvider>
      {isFlyoutOpen && <ExternalSourceFlyout onClose={closeFlyout} onDone={closeFlyout} />}
    </div>
  );
};
