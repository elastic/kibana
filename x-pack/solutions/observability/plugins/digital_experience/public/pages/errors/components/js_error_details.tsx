/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiProgress,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { APPLICATION_SOURCE } from '../../../../common/application_source';
import type { ApplicationErrorsResponse, JsErrorDetails } from '../../../../common/types/errors';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, ERRORS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import { useFormatters } from '../../../hooks/use_formatters';
import { LAST_SEEN_LABEL, OCCURRENCES_LABEL } from '../../../labels';
import { useErrorDetails } from '../hooks/use_application_errors';

const SESSIONS_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.sampleSessions', {
  defaultMessage: 'Sample sessions',
});
const BROWSERS_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.browsers', {
  defaultMessage: 'Top browsers',
});

function SampleSessions({
  serviceName,
  sessions,
}: {
  serviceName: string;
  sessions: JsErrorDetails['sampleSessions'];
}) {
  const { sessionHref } = useApplicationLinks(serviceName, APPLICATION_SOURCE.otel);
  const { formatDate, formatNumber } = useFormatters();
  return (
    <>
      <EuiTitle size="xs">
        <h3>{SESSIONS_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiBasicTable
        tableCaption={SESSIONS_TITLE}
        items={sessions}
        columns={[
          {
            field: 'sessionId',
            name: i18n.translate('xpack.digitalExperience.errors.flyout.session', {
              defaultMessage: 'Session',
            }),
            render: (id: string) => (
              <EuiLink
                className="eui-textTruncate"
                title={id}
                data-test-subj="digitalExperienceErrorSampleSession"
                href={sessionHref(id)}
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSION,
                  element: ERRORS_EBT_ELEMENTS.SAMPLE_SESSION,
                })}
              >
                {id}
              </EuiLink>
            ),
          },
          {
            field: 'browser',
            name: i18n.translate('xpack.digitalExperience.errors.flyout.browser', {
              defaultMessage: 'Browser',
            }),
            render: (browser: string | null) => browser ?? <EmptyCellValue />,
          },
          { field: 'count', name: OCCURRENCES_LABEL, align: 'right', render: formatNumber },
          { field: 'lastSeen', name: LAST_SEEN_LABEL, render: formatDate },
        ]}
      />
    </>
  );
}

export function JsErrorGroupDetails({
  serviceName,
  fingerprint,
  range,
  count,
}: {
  serviceName: string;
  fingerprint: string;
  range: ApplicationErrorsResponse['histogramRange'];
  count: number;
}) {
  const { response, isLoading, error, refresh } = useErrorDetails(serviceName, fingerprint, range);
  const { formatKpiPercent, formatNumber } = useFormatters();
  if (error) {
    return (
      <LoadErrorPrompt
        data-test-subj="digitalExperienceErrorDetailsFailure"
        retryDataTestSubj="digitalExperienceErrorDetailsRetry"
        retryEbtElement={ERRORS_EBT_ELEMENTS.RETRY_DETAILS}
        title={i18n.translate('xpack.digitalExperience.errors.flyout.loadFailure', {
          defaultMessage: 'Could not load browsers and sample sessions',
        })}
        error={error}
        onRetry={refresh}
      />
    );
  }
  if (isLoading || !response) {
    return <EuiSkeletonText lines={3} contentAriaLabel={BROWSERS_TITLE} />;
  }
  const { browsers, sampleSessions } = response;
  return (
    <>
      {browsers.length > 0 && (
        <div data-test-subj="digitalExperienceErrorBrowsers">
          <EuiTitle size="xs">
            <h3>{BROWSERS_TITLE}</h3>
          </EuiTitle>
          <EuiSpacer size="s" />
          {browsers.map(({ name, count: occurrences }) => (
            <div key={name}>
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false} css={{ width: '25%' }}>
                  <EuiText size="s" className="eui-textTruncate" title={name}>
                    {name}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiProgress
                    size="s"
                    color="primary"
                    value={occurrences}
                    max={count}
                    aria-label={name}
                  />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs">
                    {formatNumber(occurrences)} · {formatKpiPercent(occurrences / count)}
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiSpacer size="s" />
            </div>
          ))}
          <EuiSpacer size="m" />
        </div>
      )}
      {sampleSessions.length > 0 && (
        <SampleSessions serviceName={serviceName} sessions={sampleSessions} />
      )}
    </>
  );
}
