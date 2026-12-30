/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { CircuitBreakerError } from '@kbn/search-errors';
import type { PanelMessageMapper } from './types';

// The breakers that stop a search to keep a node from running out of memory. Any other breaker
// keeps the existing error until https://github.com/elastic/kibana/issues/311914.
const MEMORY_LIMIT_BREAKERS: readonly string[] = ['request', 'parent'];

const isMemoryLimit = ({ breakerNames }: CircuitBreakerError): boolean =>
  breakerNames.length > 0 &&
  breakerNames.every((name) => name !== undefined && MEMORY_LIMIT_BREAKERS.includes(name));

/** Shows a search that Elasticsearch stopped to avoid running out of memory as the "Memory limit reached" message. */
export const mapCircuitBreaker: PanelMessageMapper = (error, context) => {
  if (!(error instanceof CircuitBreakerError) || !isMemoryLimit(error)) return undefined;

  const { refreshDashboard } = context ?? {};
  return {
    severity: 'warning',
    title: i18n.translate('presentationPanelMessage.memoryLimitReached.title', {
      defaultMessage: 'Memory limit reached',
    }),
    body: i18n.translate('presentationPanelMessage.memoryLimitReached.body', {
      defaultMessage:
        'Elasticsearch stopped this query to avoid running out of memory. Try a shorter time range or more specific filters, or try again later.',
    }),
    primaryAction: refreshDashboard
      ? {
          label: i18n.translate(
            'presentationPanelMessage.memoryLimitReached.refreshDashboardButtonLabel',
            { defaultMessage: 'Refresh dashboard' }
          ),
          onClick: refreshDashboard,
        }
      : undefined,
    onViewDetails: error.openInInspector,
    'data-test-subj': 'memoryLimitReachedMessage',
  };
};
