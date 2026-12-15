/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { CustomItemAction } from '@elastic/eui';
import { EuiButtonIcon, EuiIconTip, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { SampleRequest } from '../../../../common/types/network';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, NETWORK_EBT_ELEMENTS } from '../../../ebt_constants';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import {
  NOT_IN_APM_REASON,
  NO_BACKEND_REASONS,
  REMOTE_CLUSTER_REASON,
} from '../../../utils/trace_messages';

/** What the Trace column's links open, as its header's tooltip says. */
export const TRACE_COLUMN_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.traceColumnDescription',
  {
    defaultMessage:
      'Open the trace of the slowest request in the time range, or, in red, of the slowest request that failed. Each opens in a new tab.',
  }
);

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

const slowestDiscoverDescription = (backendSpanCount: number, reason: string) =>
  i18n.translate('xpack.digitalExperience.network.httpRequests.slowestTraceDiscoverDescription', {
    defaultMessage:
      'View the spans of the slowest request in Discover, with {count, plural, one {# backend span} other {# backend spans}}. {reason}',
    values: { count: backendSpanCount, reason },
  });

const failedDiscoverDescription = (backendSpanCount: number, reason: string) =>
  i18n.translate('xpack.digitalExperience.network.httpRequests.failedTraceDiscoverDescription', {
    defaultMessage:
      'View the spans of the slowest failed request in Discover, with {count, plural, one {# backend span} other {# backend spans}}. {reason}',
    values: { count: backendSpanCount, reason },
  });

const SLOWEST_SPAN_DISCOVER_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.slowestSpanDiscoverDescription',
  { defaultMessage: "View the slowest request's span in Discover; no backend spans in its trace" }
);

const FAILED_SPAN_DISCOVER_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.failedSpanDiscoverDescription',
  {
    defaultMessage:
      "View the slowest failed request's span in Discover; no backend spans in its trace",
  }
);

const SLOWEST_NO_BACKEND = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.slowestNoBackend',
  { defaultMessage: 'No backend spans in the trace of the slowest request' }
);

const FAILED_NO_BACKEND = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.failedNoBackend',
  { defaultMessage: 'No backend spans in the trace of the slowest failed request' }
);

const TRACE_KINDS = {
  slowest: {
    color: 'primary',
    description: slowestDescription,
    discoverDescription: slowestDiscoverDescription,
    spanDiscoverDescription: SLOWEST_SPAN_DISCOVER_DESCRIPTION,
    noBackend: SLOWEST_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkSlowestTraceLink',
    discoverTestSubj: 'digitalExperienceNetworkSlowestDiscoverLink',
    noBackendTestSubj: 'digitalExperienceNetworkSlowestNoBackend',
  },
  failed: {
    color: 'danger',
    description: failedDescription,
    discoverDescription: failedDiscoverDescription,
    spanDiscoverDescription: FAILED_SPAN_DISCOVER_DESCRIPTION,
    noBackend: FAILED_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkFailedTraceLink',
    discoverTestSubj: 'digitalExperienceNetworkFailedDiscoverLink',
    noBackendTestSubj: 'digitalExperienceNetworkFailedNoBackend',
  },
} as const;

/**
 * One request's trace: a link to it in APM, or, when no service but the browser reported a span for
 * it, the reason there is nothing to open. A trace APM has no transaction of, or of a remote
 * cluster, is read in Discover instead, and so is the request's own span without backend spans
 * where `hasOwnSpan`. A request of this cluster whose spans could not be counted links to APM like
 * one that has some, and nothing shows where the user can't open what it would link to.
 */
function RequestTrace({
  kind,
  request,
  hasOwnSpan,
}: {
  kind: keyof typeof TRACE_KINDS;
  request: SampleRequest | null;
  hasOwnSpan: boolean;
}) {
  const toTraceHref = useTraceHref();
  const toDiscoverHref = useTraceDiscoverHref();
  if (!request) {
    return null;
  }
  const {
    color,
    description,
    discoverDescription,
    spanDiscoverDescription,
    noBackend,
    linkTestSubj,
    discoverTestSubj,
    noBackendTestSubj,
  } = TRACE_KINDS[kind];
  const { traceId, backendSpanCount, openableInApm } = request;
  const apmHref = toTraceHref(traceId, request);
  const discoverLink = (href: string, discoverLabel: string) => (
    <EuiToolTip content={discoverLabel} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="productDiscover"
        color={color}
        href={href}
        target="_blank"
        aria-label={discoverLabel}
        data-test-subj={discoverTestSubj}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
          element: NETWORK_EBT_ELEMENTS.TRACE_DISCOVER_LINK,
        })}
      />
    </EuiToolTip>
  );

  // The app's own span is still there to read, e.g. a mobile request to an uninstrumented API.
  const spanHref = backendSpanCount === 0 && hasOwnSpan && toDiscoverHref(traceId, request);
  if (spanHref) {
    return discoverLink(spanHref, spanDiscoverDescription);
  }

  if (backendSpanCount === 0) {
    if (!apmHref) {
      return null;
    }
    return (
      <EuiIconTip
        type="minusCircle"
        color="subdued"
        title={noBackend}
        content={NO_BACKEND_REASONS}
        aria-label={`${noBackend}. ${NO_BACKEND_REASONS}`}
        iconProps={{ 'data-test-subj': noBackendTestSubj }}
      />
    );
  }

  // A remote cluster's trace is read in Discover there, as APM reads this cluster's indices only;
  // so is one with spans but no transaction. A remote count not made links there unlabelled.
  const isRemote = request.cluster !== undefined;
  if ((backendSpanCount !== null && openableInApm === false) || isRemote) {
    const discoverHref = toDiscoverHref(traceId, request);
    if (!discoverHref) {
      return null;
    }
    // The server says no remote trace is openable in APM, whatever its transactions, so a remote
    // trace is in Discover for its cluster.
    const reason = isRemote ? REMOTE_CLUSTER_REASON : NOT_IN_APM_REASON;
    return discoverLink(
      discoverHref,
      backendSpanCount === null ? description(null) : discoverDescription(backendSpanCount, reason)
    );
  }

  if (!apmHref) {
    return null;
  }
  const linkDescription = description(backendSpanCount);
  return (
    <EuiToolTip content={linkDescription} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="chartWaterfall"
        color={color}
        href={apmHref}
        target="_blank"
        aria-label={linkDescription}
        data-test-subj={linkTestSubj}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_TRACE,
          element: NETWORK_EBT_ELEMENTS.TRACE_LINK,
        })}
      />
    </EuiToolTip>
  );
}

/** A table row with the requests whose traces its Trace actions open. */
interface WithSampleRequests {
  slowestRequest: SampleRequest | null;
  slowestFailedRequest: SampleRequest | null;
}

/**
 * The Trace column's row actions: the trace of a group's slowest request and of its slowest failed
 * request, each only where the group has that request.
 */
export const requestTraceActions = <T extends WithSampleRequests>({
  hasOwnSpan = false,
}: {
  /**
   * Whether the request's own span is worth opening without backend spans, e.g. a mobile app's
   * request to an uninstrumented API; the browser's tab keeps its marker.
   */
  hasOwnSpan?: boolean;
} = {}): Array<CustomItemAction<T>> => [
  {
    available: ({ slowestRequest }) => slowestRequest !== null,
    render: ({ slowestRequest }) => (
      <RequestTrace kind="slowest" request={slowestRequest} hasOwnSpan={hasOwnSpan} />
    ),
  },
  {
    available: ({ slowestFailedRequest }) => slowestFailedRequest !== null,
    render: ({ slowestFailedRequest }) => (
      <RequestTrace kind="failed" request={slowestFailedRequest} hasOwnSpan={hasOwnSpan} />
    ),
  },
];
