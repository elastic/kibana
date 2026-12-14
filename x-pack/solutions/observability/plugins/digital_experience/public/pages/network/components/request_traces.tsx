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
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import { NOT_IN_APM_REASON, NO_BACKEND_REASONS } from '../../../utils/trace_messages';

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

const slowestDiscoverDescription = (backendSpanCount: number) =>
  i18n.translate('xpack.digitalExperience.network.httpRequests.slowestTraceDiscoverDescription', {
    defaultMessage:
      'View the spans of the slowest request in Discover, with {count, plural, one {# backend span} other {# backend spans}}. {reason}',
    values: { count: backendSpanCount, reason: NOT_IN_APM_REASON },
  });

const failedDiscoverDescription = (backendSpanCount: number) =>
  i18n.translate('xpack.digitalExperience.network.httpRequests.failedTraceDiscoverDescription', {
    defaultMessage:
      'View the spans of the slowest failed request in Discover, with {count, plural, one {# backend span} other {# backend spans}}. {reason}',
    values: { count: backendSpanCount, reason: NOT_IN_APM_REASON },
  });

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
    label: SLOWEST_LABEL,
    description: slowestDescription,
    discoverDescription: slowestDiscoverDescription,
    noBackend: SLOWEST_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkSlowestTraceLink',
    discoverTestSubj: 'digitalExperienceNetworkSlowestDiscoverLink',
    noBackendTestSubj: 'digitalExperienceNetworkSlowestNoBackend',
  },
  failed: {
    label: FAILED_LABEL,
    description: failedDescription,
    discoverDescription: failedDiscoverDescription,
    noBackend: FAILED_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkFailedTraceLink',
    discoverTestSubj: 'digitalExperienceNetworkFailedDiscoverLink',
    noBackendTestSubj: 'digitalExperienceNetworkFailedNoBackend',
  },
} as const;

/**
 * One request's trace: a link to it in APM, or, when no service but the browser reported a span for
 * it, the reason there is nothing to open. A trace APM has no transaction of, or of a remote
 * cluster, is read in Discover instead. A request of this cluster whose spans could not be counted
 * links to APM like one that has some, and nothing shows where the user can't open what it would
 * link to.
 */
function RequestTrace({
  kind,
  request,
}: {
  kind: keyof typeof TRACE_KINDS;
  request: SampleRequest | null;
}) {
  const toTraceHref = useTraceHref();
  const toDiscoverHref = useTraceDiscoverHref();
  if (!request) {
    return null;
  }
  const {
    label,
    description,
    discoverDescription,
    noBackend,
    linkTestSubj,
    discoverTestSubj,
    noBackendTestSubj,
  } = TRACE_KINDS[kind];
  const { traceId, backendSpanCount, openableInApm } = request;
  const apmHref = toTraceHref(traceId, request);

  if (backendSpanCount === 0) {
    if (!apmHref) {
      return null;
    }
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

  // A remote cluster's trace is read in Discover there, as APM reads this cluster's indices only;
  // so is one with spans but no transaction. A remote count not made links there unlabelled.
  const isRemote = request.cluster !== undefined;
  if ((backendSpanCount !== null && openableInApm === false) || isRemote) {
    const discoverHref = toDiscoverHref(traceId, request);
    if (!discoverHref) {
      return null;
    }
    const discoverLabel =
      backendSpanCount === null ? description(null) : discoverDescription(backendSpanCount);
    return (
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="xs"
          iconType="productDiscover"
          href={discoverHref}
          aria-label={discoverLabel}
          title={discoverLabel}
          data-test-subj={discoverTestSubj}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
            element: NETWORK_EBT_ELEMENTS.TRACE_DISCOVER_LINK,
          })}
        >
          {label}
        </EuiButtonEmpty>
      </EuiFlexItem>
    );
  }

  if (!apmHref) {
    return null;
  }
  const linkDescription = description(backendSpanCount);
  return (
    <EuiFlexItem grow={false}>
      <EuiButtonEmpty
        size="xs"
        iconType="chartWaterfall"
        href={apmHref}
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
