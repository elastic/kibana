/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { SampleRequest } from '../../../../common/types/network';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, NETWORK_EBT_ELEMENTS } from '../../../ebt_constants';
import { useTraceHref } from '../../../hooks/use_trace_href';

const SLOWEST_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.slowestTrace', {
  defaultMessage: 'Slowest',
});

const FAILED_LABEL = i18n.translate('xpack.digitalExperience.network.httpRequests.failedTrace', {
  defaultMessage: 'Failed',
});

const slowestDescription = (backendSpanCount: number | null) =>
  backendSpanCount === null
    ? i18n.translate('xpack.digitalExperience.network.httpRequests.slowestTraceDescription', {
        defaultMessage: 'View the trace of the slowest request',
      })
    : i18n.translate(
        'xpack.digitalExperience.network.httpRequests.slowestTraceBackendDescription',
        {
          defaultMessage:
            'View the trace of the slowest request, with {count, plural, one {# backend span} other {# backend spans}}',
          values: { count: backendSpanCount },
        }
      );

const failedDescription = (backendSpanCount: number | null) =>
  backendSpanCount === null
    ? i18n.translate('xpack.digitalExperience.network.httpRequests.failedTraceDescription', {
        defaultMessage: 'View the trace of the slowest failed request',
      })
    : i18n.translate('xpack.digitalExperience.network.httpRequests.failedTraceBackendDescription', {
        defaultMessage:
          'View the trace of the slowest failed request, with {count, plural, one {# backend span} other {# backend spans}}',
        values: { count: backendSpanCount },
      });

const SLOWEST_NO_BACKEND = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.slowestNoBackend',
  { defaultMessage: 'No backend spans in the trace of the slowest request' }
);

const FAILED_NO_BACKEND = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.failedNoBackend',
  { defaultMessage: 'No backend spans in the trace of the slowest failed request' }
);

const NO_BACKEND_REASONS = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.noBackendReasons',
  {
    defaultMessage:
      'No other service reported a span for it. Its backend may not be instrumented or may not get the trace context from the browser (a request to another origin needs the server to allow the trace headers in CORS), or the spans may have been sampled out or have expired.',
  }
);

const TRACE_KINDS = {
  slowest: {
    label: SLOWEST_LABEL,
    description: slowestDescription,
    noBackend: SLOWEST_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkSlowestTraceLink',
    noBackendTestSubj: 'digitalExperienceNetworkSlowestNoBackend',
  },
  failed: {
    label: FAILED_LABEL,
    description: failedDescription,
    noBackend: FAILED_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkFailedTraceLink',
    noBackendTestSubj: 'digitalExperienceNetworkFailedNoBackend',
  },
} as const;

/**
 * One request's trace: a link to it in APM, or, when no service but the browser reported a span for
 * it, the reason there is nothing to open. A request whose spans could not be counted links like
 * one that has some, and nothing shows where the user can't open APM.
 */
function RequestTrace({
  kind,
  request,
}: {
  kind: keyof typeof TRACE_KINDS;
  request: SampleRequest | null;
}) {
  const toTraceHref = useTraceHref();
  if (!request) {
    return null;
  }
  const { label, description, noBackend, linkTestSubj, noBackendTestSubj } = TRACE_KINDS[kind];

  if (request.backendSpanCount === 0) {
    return (
      <EuiFlexItem grow={false}>
        <EuiToolTip title={noBackend} content={NO_BACKEND_REASONS}>
          <EuiText
            size="xs"
            color="subdued"
            tabIndex={0}
            aria-label={`${noBackend}. ${NO_BACKEND_REASONS}`}
            data-test-subj={noBackendTestSubj}
          >
            <EuiIcon type="minusCircle" size="s" aria-hidden={true} /> {label}
          </EuiText>
        </EuiToolTip>
      </EuiFlexItem>
    );
  }

  const href = toTraceHref(request.traceId, request);
  if (!href) {
    return null;
  }
  const linkDescription = description(request.backendSpanCount);
  return (
    <EuiFlexItem grow={false}>
      <EuiButtonEmpty
        size="xs"
        iconType="chartWaterfall"
        href={href}
        aria-label={linkDescription}
        title={linkDescription}
        data-test-subj={linkTestSubj}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_TRACE,
          element: NETWORK_EBT_ELEMENTS.TRACE_LINK,
        })}
      >
        {label}
      </EuiButtonEmpty>
    </EuiFlexItem>
  );
}

/**
 * The traces of the slowest request and of the slowest failed request of a group, to follow into
 * the backend; empty without either.
 */
export function RequestTraces({
  slowestRequest,
  slowestFailedRequest,
}: {
  slowestRequest: SampleRequest | null;
  slowestFailedRequest: SampleRequest | null;
}) {
  if (!slowestRequest && !slowestFailedRequest) {
    return <EmptyCellValue />;
  }
  return (
    <EuiFlexGroup gutterSize="xs" responsive={false} wrap={false} alignItems="center">
      <RequestTrace kind="slowest" request={slowestRequest} />
      <RequestTrace kind="failed" request={slowestFailedRequest} />
    </EuiFlexGroup>
  );
}
