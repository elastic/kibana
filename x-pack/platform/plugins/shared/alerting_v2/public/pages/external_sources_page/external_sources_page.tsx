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
import { useQueryClient } from '@kbn/react-query';
import { experimentalBadge } from '../../components/experimental_badge';
import { CreateExternalSourceFlyout } from '../../components/external_source_form/create_external_source_flyout';
import { ExternalSourcesTable } from '../../components/external_sources/external_sources_table';
import { useFetchExternalSources } from '../../hooks/use_fetch_external_sources';
import { externalSourceKeys } from '../../hooks/query_key_factory';

const EXTERNAL_SOURCES_PAGE_TITLE = i18n.translate('xpack.alertingV2.externalSources.pageTitle', {
  defaultMessage: 'External sources',
});

const getExternalSourcesMenu = ({ onConnect }: { onConnect: () => void }): AppHeaderMenu => ({
  primaryActionItem: {
    id: 'connectExternalSource',
    label: i18n.translate('xpack.alertingV2.externalSources.connectSourceButton', {
      defaultMessage: 'Connect source',
    }),
    iconType: 'plusCircle',
    run: onConnect,
    testId: 'connectExternalSourceButton',
  },
});

/** Lists the external sources of the current space and opens the flyout that connects a new one. */
export const ExternalSourcesPage = () => {
  const { data: sources = [], isLoading, error } = useFetchExternalSources();
  const queryClient = useQueryClient();
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);

  const openFlyout = useCallback(() => setIsFlyoutOpen(true), []);
  const closeFlyout = useCallback(() => setIsFlyoutOpen(false), []);
  const handleDone = useCallback(() => {
    setIsFlyoutOpen(false);
    queryClient.invalidateQueries(externalSourceKeys.all);
  }, [queryClient]);

  const menu = useMemo(() => getExternalSourcesMenu({ onConnect: openFlyout }), [openFlyout]);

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
      {isFlyoutOpen && <CreateExternalSourceFlyout onClose={closeFlyout} onDone={handleDone} />}
    </div>
  );
};
