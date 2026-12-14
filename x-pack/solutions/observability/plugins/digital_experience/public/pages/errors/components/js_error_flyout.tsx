/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiDescriptionList,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { PlaintextStacktrace } from '@kbn/event-stacktrace';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { JsErrorGroup } from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import { LAST_SEEN_LABEL, OCCURRENCES_LABEL, UNKNOWN_ERROR_TYPE_LABEL } from '../../../labels';

const NO_STACKTRACE_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.noStacktrace', {
  defaultMessage: 'These errors have no stack trace, so they are grouped by type and message',
});

const LATEST_STACKTRACE_TITLE = i18n.translate(
  'xpack.digitalExperience.errors.flyout.latestStacktrace',
  { defaultMessage: 'Latest stack trace' }
);

/**
 * The latest stack trace of an error group, as the example of the group, or its latest message under
 * a note when it has none.
 */
function ErrorStacktrace({ type, message, stacktrace }: JsErrorGroup) {
  if (stacktrace === null) {
    return (
      <KbnInfoCallout size="s" title={NO_STACKTRACE_TITLE}>
        {message}
      </KbnInfoCallout>
    );
  }
  // `PlaintextStacktrace` takes no `data-test-subj`.
  return (
    <>
      <EuiTitle size="xs">
        <h3>{LATEST_STACKTRACE_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <div data-test-subj="digitalExperienceErrorStacktrace">
        <PlaintextStacktrace
          type={type ?? undefined}
          message={message ?? undefined}
          stacktrace={stacktrace}
        />
      </div>
    </>
  );
}

/** One error group: its counts and its latest stack trace. */
export function JsErrorFlyout({ error, onClose }: { error: JsErrorGroup; onClose: () => void }) {
  const { formatNumber, formatDate } = useFormatters();
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceJsErrorFlyoutTitle' });
  const { type, count, lastSeen } = error;
  const details = [
    { title: OCCURRENCES_LABEL, description: formatNumber(count) },
    ...(lastSeen ? [{ title: LAST_SEEN_LABEL, description: formatDate(lastSeen) }] : []),
  ];

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceErrorFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>{type ?? UNKNOWN_ERROR_TYPE_LABEL}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiDescriptionList type="column" compressed listItems={details} />
        <EuiSpacer size="l" />
        <ErrorStacktrace {...error} />
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}
