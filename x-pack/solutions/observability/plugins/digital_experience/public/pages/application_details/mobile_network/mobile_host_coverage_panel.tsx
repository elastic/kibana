/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiProgress, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { MOBILE_HOST_TRACES_ROWS } from '../../../../common/mobile/network';
import type { MobileHostCoverageResponse } from '../../../../common/types/network';
import { useFormatters } from '../../../hooks/use_formatters';
import { CHECK_APP_PROPAGATION } from '../../../utils/trace_messages';
import { HostCoverage } from '../../network/components/host_coverage';

const HELP = i18n.translate('xpack.digitalExperience.mobile.network.hostCoverageHelp', {
  defaultMessage:
    'Share of checked traces with backend spans, for the traces that have a request to each host. An app sends the trace context only to the hosts its SDK is set up for, so a host you do not own without backend spans is expected. A trace with backend spans counts for every host it called. Unchecked traces are excluded.',
});

const ERROR = i18n.translate('xpack.digitalExperience.mobile.network.coverageError', {
  defaultMessage: 'Backend coverage is unavailable. Refresh to try again.',
});

/** The traces of the app's requests by request host, and how many have backend spans. */
export function MobileHostCoveragePanel({
  coverage,
  isLoading,
  hasError,
}: {
  coverage: MobileHostCoverageResponse | undefined;
  isLoading: boolean;
  hasError: boolean;
}) {
  const { formatNumber } = useFormatters();
  if (isLoading) {
    return <EuiProgress size="xs" data-test-subj="digitalExperienceMobileHostCoverageLoading" />;
  }
  if (hasError) {
    return (
      <EuiPanel
        hasBorder
        hasShadow={false}
        data-test-subj="digitalExperienceMobileHostCoverageError"
      >
        <EuiText size="s" color="subdued">
          {ERROR}
        </EuiText>
      </EuiPanel>
    );
  }
  if (!coverage || coverage.hosts.length === 0) {
    return null;
  }
  return (
    <EuiPanel hasBorder hasShadow={false}>
      <HostCoverage
        hosts={coverage.hosts}
        help={HELP}
        hint={
          <EuiText size="s" color="subdued">
            {CHECK_APP_PROPAGATION}
          </EuiText>
        }
        note={
          coverage.isTruncated
            ? i18n.translate('xpack.digitalExperience.mobile.network.coverageTruncated', {
                defaultMessage:
                  'The app has more traces than are counted here. The counts are of the first {count} trace and host pairs.',
                values: { count: formatNumber(MOBILE_HOST_TRACES_ROWS) },
              })
            : undefined
        }
        hasDivider={false}
        data-test-subj="digitalExperienceMobileHostCoverage"
      />
    </EuiPanel>
  );
}
