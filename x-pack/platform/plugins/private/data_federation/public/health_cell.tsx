/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useEffect, useState } from 'react';
import type { EuiHealthProps } from '@elastic/eui';
import { EuiHealth, EuiLoadingSpinner, EuiToolTip } from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import type { HealthResult, HealthStatus, HealthStatusRequest } from './health_status';
import { loadHealthStatus } from './health_status';
import { mainTranslations } from './main_i18n';
import type { DataFederationKibanaServices } from './types';

const HEALTH_COLORS: Readonly<Record<HealthStatus, EuiHealthProps['color']>> = {
  working: 'success',
  error: 'danger',
  disabled: 'subdued',
};

export type HealthCellProps = HealthStatusRequest;

/** Table cell that asynchronously loads and displays the health of a dataset or data source. */
export const HealthCell: FunctionComponent<HealthCellProps> = ({ name, itemType, disabled }) => {
  const {
    services: { datasetsClient },
  } = useKibana<DataFederationKibanaServices>();
  const [result, setResult] = useState<HealthResult | null>(null);

  useEffect(() => {
    const abortController = new AbortController();
    setResult(null);

    const load = async () => {
      try {
        setResult(
          await loadHealthStatus(
            { name, itemType, disabled },
            abortController.signal,
            datasetsClient
          )
        );
      } catch {
        // Aborted on unmount or when the props change; nothing to update.
      }
    };
    load();

    return () => abortController.abort();
  }, [name, itemType, disabled, datasetsClient]);

  if (result === null) {
    return (
      <EuiLoadingSpinner
        size="s"
        aria-label={mainTranslations.columns.health.loading}
        data-test-subj="dataFederationHealthLoading"
      />
    );
  }

  const { status, error } = result;
  const health = (
    <EuiHealth color={HEALTH_COLORS[status]} data-test-subj={`dataFederationHealth-${status}`}>
      {mainTranslations.columns.health[status]}
    </EuiHealth>
  );

  if (error === undefined) {
    return health;
  }

  return (
    <EuiToolTip content={error} data-test-subj="dataFederationHealthErrorTooltip">
      <span tabIndex={0}>{health}</span>
    </EuiToolTip>
  );
};
