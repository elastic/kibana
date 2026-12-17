/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { experimentalBadge } from '../../components/experimental_badge';
import { ExternalSourcesTable } from '../../components/external_sources/external_sources_table';
import { useFetchExternalSources } from '../../hooks/use_fetch_external_sources';

const EXTERNAL_SOURCES_PAGE_TITLE = i18n.translate('xpack.alertingV2.externalSources.pageTitle', {
  defaultMessage: 'External Sources',
});

/** Lists the external sources of the current space. */
export const ExternalSourcesPage = () => {
  const { data: sources = [], isLoading, error } = useFetchExternalSources();

  return (
    <div data-test-subj="alertingV2ExternalSourcesPage">
      <AppHeader title={EXTERNAL_SOURCES_PAGE_TITLE} badges={[experimentalBadge]} spacing="bleed" />
      <EuiSpacer size="m" />
      <ExternalSourcesTable items={sources} isLoading={isLoading} error={error} />
    </div>
  );
};
