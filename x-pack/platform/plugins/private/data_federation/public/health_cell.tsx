/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useEffect, useState } from 'react';
import type { EuiHealthProps } from '@elastic/eui';
import { EuiHealth, EuiLoadingSpinner } from '@elastic/eui';

import type { HealthStatus, HealthStatusRequest } from './health_status';
import { loadHealthStatus } from './health_status';
import { mainTranslations } from './main_i18n';

const HEALTH_COLORS: Readonly<Record<HealthStatus, EuiHealthProps['color']>> = {
  working: 'success',
  error: 'danger',
  disabled: 'subdued',
};

export type HealthCellProps = HealthStatusRequest;

/** Table cell that asynchronously loads and displays the health of a dataset or data source. */
export const HealthCell: FunctionComponent<HealthCellProps> = ({ name, itemType, disabled }) => {
  const [status, setStatus] = useState<HealthStatus | null>(null);

  useEffect(() => {
    const abortController = new AbortController();
    setStatus(null);

    const load = async () => {
      try {
        setStatus(await loadHealthStatus({ name, itemType, disabled }, abortController.signal));
      } catch {
        // Aborted on unmount or when the props change; nothing to update.
      }
    };
    load();

    return () => abortController.abort();
  }, [name, itemType, disabled]);

  if (status === null) {
    return (
      <EuiLoadingSpinner
        size="s"
        aria-label={mainTranslations.columns.health.loading}
        data-test-subj="dataFederationHealthLoading"
      />
    );
  }

  return (
    <EuiHealth color={HEALTH_COLORS[status]} data-test-subj={`dataFederationHealth-${status}`}>
      {mainTranslations.columns.health[status]}
    </EuiHealth>
  );
};
