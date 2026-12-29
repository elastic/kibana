/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { AppHeaderMenu } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { experimentalBadge } from '../../components/experimental_badge';
import { ExternalSourceFlyout } from '../../components/external_source_form/external_source_flyout';
import { ExternalSourcesTable } from '../../components/external_sources/external_sources_table';
import {
  ALERTS_PRIVILEGE_LABEL,
  CONNECTORS_PRIVILEGE_LABEL,
  useCanCreateExternalSource,
  type ExternalSourceCreatePrivileges,
} from '../../hooks/use_can_create_external_source';
import { useFetchExternalSources } from '../../hooks/use_fetch_external_sources';
import { useFetchExternalSourceTypes } from '../../hooks/use_fetch_external_source_types';
import { hasAvailableExternalSourceType } from '../../lib/external_sources/get_available_external_source_types';

const EXTERNAL_SOURCES_PAGE_TITLE = i18n.translate('xpack.alertingV2.externalSources.pageTitle', {
  defaultMessage: 'External sources',
});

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
  const { data: sources = [], isLoading, error } = useFetchExternalSources();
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
      <ExternalSourcesTable items={sources} isLoading={isLoading} error={error} />
      {isFlyoutOpen && <ExternalSourceFlyout onClose={closeFlyout} onDone={closeFlyout} />}
    </div>
  );
};
