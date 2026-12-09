/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  FailureCategory,
  FailureClassification,
} from '../../../common/ci_runs/failure_category';

const CATEGORY_LABELS: Record<FailureCategory, string> = {
  timeout: i18n.translate('xpack.evals.onDemandRun.failure.timeout', {
    defaultMessage: 'Timeout',
  }),
  rate_limited: i18n.translate('xpack.evals.onDemandRun.failure.rateLimited', {
    defaultMessage: 'Rate limited',
  }),
  auth: i18n.translate('xpack.evals.onDemandRun.failure.auth', {
    defaultMessage: 'Auth error',
  }),
  infrastructure: i18n.translate('xpack.evals.onDemandRun.failure.infrastructure', {
    defaultMessage: 'Infrastructure',
  }),
  assertion: i18n.translate('xpack.evals.onDemandRun.failure.assertion', {
    defaultMessage: 'Assertion failed',
  }),
  error: i18n.translate('xpack.evals.onDemandRun.failure.error', {
    defaultMessage: 'Error',
  }),
};

const CATEGORY_DESCRIPTIONS: Record<FailureCategory, string> = {
  timeout: i18n.translate('xpack.evals.onDemandRun.failure.timeoutDescription', {
    defaultMessage: 'The step or a call inside it ran out of time.',
  }),
  rate_limited: i18n.translate('xpack.evals.onDemandRun.failure.rateLimitedDescription', {
    defaultMessage: 'A model or service rejected requests for being too frequent (HTTP 429).',
  }),
  auth: i18n.translate('xpack.evals.onDemandRun.failure.authDescription', {
    defaultMessage: 'A request was rejected as unauthorized or forbidden.',
  }),
  infrastructure: i18n.translate('xpack.evals.onDemandRun.failure.infrastructureDescription', {
    defaultMessage:
      "Connections failed (for example to the Kibana under test), so this likely isn't about the model's answers.",
  }),
  assertion: i18n.translate('xpack.evals.onDemandRun.failure.assertionDescription', {
    defaultMessage: 'A test assertion failed: the output did not match what the spec expected.',
  }),
  error: i18n.translate('xpack.evals.onDemandRun.failure.errorDescription', {
    defaultMessage: 'The step failed with an error that does not match a known category.',
  }),
};

const CATEGORY_COLORS: Record<FailureCategory, string> = {
  timeout: 'warning',
  rate_limited: 'warning',
  auth: 'warning',
  infrastructure: 'warning',
  assertion: 'danger',
  error: 'default',
};

/** Rules-based failure category of a step, with its description and key log line on hover. */
export const FailureCategoryBadge: React.FC<{ classification: FailureClassification }> = ({
  classification: { category, headline },
}) => (
  <EuiToolTip
    title={CATEGORY_LABELS[category]}
    content={
      <>
        <p>{CATEGORY_DESCRIPTIONS[category]}</p>
        {headline && (
          <p>
            <code>{headline}</code>
          </p>
        )}
      </>
    }
  >
    <EuiBadge
      color={CATEGORY_COLORS[category]}
      tabIndex={0}
      data-test-subj={`evalsOnDemandRunFailureCategory-${category}`}
    >
      {CATEGORY_LABELS[category]}
    </EuiBadge>
  </EuiToolTip>
);
