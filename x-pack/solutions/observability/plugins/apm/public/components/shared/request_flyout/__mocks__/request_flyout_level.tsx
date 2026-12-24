/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { RequestFlyoutChildProvider } from '../request_flyout_child';
import { useOptionalRequestFlyoutContext } from '../request_flyout_context';

/** Test stand-in: the title, a menu action, and either the queried connection or a no-metrics marker. */
export function RequestFlyoutLevel({
  title,
  flyoutMenuProps,
  childFlyoutKey,
}: {
  title: React.ReactNode;
  childFlyoutKey?: string;
  flyoutMenuProps?: {
    trailingActions?: Array<{
      onClick?: () => void;
      'data-test-subj'?: string;
      'data-ebt-action'?: string;
      'data-ebt-element'?: string;
    }>;
  };
}) {
  const context = useOptionalRequestFlyoutContext();
  const directionSwitch = flyoutMenuProps?.trailingActions?.[0];

  return (
    <RequestFlyoutChildProvider render={() => null}>
      <div data-test-subj="requestFlyoutLevel" data-child-flyout-key={childFlyoutKey}>
        <span data-test-subj="requestFlyoutTitle">{title}</span>
        {directionSwitch ? (
          <button
            data-test-subj={directionSwitch['data-test-subj']}
            data-ebt-action={directionSwitch['data-ebt-action']}
            data-ebt-element={directionSwitch['data-ebt-element']}
            onClick={directionSwitch.onClick}
          />
        ) : null}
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
