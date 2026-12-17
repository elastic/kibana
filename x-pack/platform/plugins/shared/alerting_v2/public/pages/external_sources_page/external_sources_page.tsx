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
import { CreateExternalSourceFlyout } from '../../components/external_source_form/create_external_source_flyout';
import { ExternalSourcesTable } from '../../components/external_sources/external_sources_table';
import {
  ALERTS_PRIVILEGE_LABEL,
  CONNECTORS_PRIVILEGE_LABEL,
  useCanCreateExternalSource,
  type ExternalSourceCreatePrivileges,
} from '../../hooks/use_can_create_external_source';
import { useFetchExternalSources } from '../../hooks/use_fetch_external_sources';

const EXTERNAL_SOURCES_PAGE_TITLE = i18n.translate('xpack.alertingV2.externalSources.pageTitle', {
  defaultMessage: 'External sources',
});

const PRIVILEGES_EXPLANATION = i18n.translate(
  'xpack.alertingV2.externalSources.connectSourcePrivilegesExplanation',
  {
    defaultMessage:
      'External sources use connectors to receive events from 3rd party platforms and write alerts.',
  }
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
  const askAdministrator = i18n.translate(
    'xpack.alertingV2.externalSources.connectSourceMissingPrivilegesContent',
    {
      defaultMessage: 'Ask your administrator for: {privileges}',
      values: { privileges: missingPrivileges.join(', ') },
    }
  );
  return `${PRIVILEGES_EXPLANATION} ${askAdministrator}`;
};

const getExternalSourcesMenu = ({
  onConnect,
  missingPrivilegesTooltip,
}: {
  onConnect: () => void;
  missingPrivilegesTooltip: string | undefined;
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
      : {}),
  },
});

/** Lists the external sources of the current space and opens the flyout that connects a new one. */
export const ExternalSourcesPage = () => {
  const { data: sources = [], isLoading, error } = useFetchExternalSources();
  const { canWriteAlerts, canCreateConnectors } = useCanCreateExternalSource();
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
      }),
    [openFlyout, canWriteAlerts, canCreateConnectors]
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
      {isFlyoutOpen && <CreateExternalSourceFlyout onClose={closeFlyout} onDone={closeFlyout} />}
    </div>
  );
};
