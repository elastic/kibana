/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { RequestFlyoutChildProvider } from '../request_flyout_child';
import { useOptionalRequestFlyoutContext } from '../request_flyout_context';

/** Test stand-in: the title, and either the queried connection or a no-metrics marker. */
export function RequestFlyoutLevel({ title }: { title: React.ReactNode }) {
  const context = useOptionalRequestFlyoutContext();

  return (
    <RequestFlyoutChildProvider render={() => null}>
      <div data-test-subj="requestFlyoutLevel">
        <span data-test-subj="requestFlyoutTitle">{title}</span>
        {context ? (
          <span data-test-subj="requestFlyoutQueriedConnection">
            {`${context.connection.sourceServiceName}:${context.connection.dependencies.join(',')}`}
          </span>
        ) : (
          <span data-test-subj="requestFlyoutNoMetricsMessage" />
        )}
      </div>
    </RequestFlyoutChildProvider>
  );
}
