/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { CustomItemAction, IconType } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps, type EbtClickAttrs } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { useTraceFlyout } from '../../../hooks/use_trace_flyout';
import type { SampleRequest } from '../../../../common/types/network';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, NETWORK_EBT_ELEMENTS } from '../../../ebt_constants';
import { useTraceDiscoverHref, useTraceHref } from '../../../hooks/use_trace_href';
import {
  NOT_IN_APM_REASON,
  CHECK_PROPAGATION,
  NO_BACKEND_REASONS,
  REMOTE_CLUSTER_REASON,
} from '../../../utils/trace_messages';

/** What the Trace column's menu opens, as its header's tooltip says. */
export const TRACE_COLUMN_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.traceColumnDescription',
  {
    defaultMessage:
      'Inspect the slowest request or the slowest failed request. Traces with an APM transaction open in a waterfall. Other spans are available in Discover.',
  }
);

const VIEW_TRACE = i18n.translate('xpack.digitalExperience.network.httpRequests.viewTrace', {
  defaultMessage: 'View trace',
});

const SLOWEST_LABEL = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.slowestRequest',
  { defaultMessage: 'Slowest request' }
);

const FAILED_LABEL = i18n.translate(
  'xpack.digitalExperience.network.httpRequests.slowestFailedRequest',
  { defaultMessage: 'Slowest failed request' }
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
    label: SLOWEST_LABEL,
    description: slowestDescription,
    discoverDescription: slowestDiscoverDescription,
    spanDiscoverDescription: SLOWEST_SPAN_DISCOVER_DESCRIPTION,
    noBackend: SLOWEST_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkSlowestTraceLink',
    discoverTestSubj: 'digitalExperienceNetworkSlowestDiscoverLink',
    noBackendTestSubj: 'digitalExperienceNetworkSlowestNoBackend',
  },
  failed: {
    label: FAILED_LABEL,
    description: failedDescription,
    discoverDescription: failedDiscoverDescription,
    spanDiscoverDescription: FAILED_SPAN_DISCOVER_DESCRIPTION,
    noBackend: FAILED_NO_BACKEND,
    linkTestSubj: 'digitalExperienceNetworkFailedTraceLink',
    discoverTestSubj: 'digitalExperienceNetworkFailedDiscoverLink',
    noBackendTestSubj: 'digitalExperienceNetworkFailedNoBackend',
  },
} as const;

type TraceKind = keyof typeof TRACE_KINDS;

/** Where a request's trace opens, or why it doesn't. */
type TraceTarget =
  | {
      href: string;
      icon: IconType;
      description: string;
      testSubj: string;
      ebt: EbtClickAttrs;
      waterfallRequest?: SampleRequest;
    }
  | { noBackend: string; testSubj: string };

const DISCOVER_EBT: EbtClickAttrs = {
  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
  element: NETWORK_EBT_ELEMENTS.TRACE_DISCOVER_LINK,
};

const APM_EBT: EbtClickAttrs = {
  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_TRACE,
  element: NETWORK_EBT_ELEMENTS.TRACE_LINK,
};

/**
 * Where one request's trace opens: in APM, or, when no service but the client reported a span for
 * it, nowhere, with the reason. A trace APM has no transaction of, or of a remote cluster, opens in
 * Discover instead, and so does the request's own span without backend spans where `hasOwnSpan`. A
 * request of this cluster whose spans could not be counted opens in APM like one that has some, and
 * there is no target where the user can't open what it would link to.
 */
const toTraceTarget = (
  kind: TraceKind,
  request: SampleRequest | null,
  hasOwnSpan: boolean,
  toTraceHref: ReturnType<typeof useTraceHref>,
  toDiscoverHref: ReturnType<typeof useTraceDiscoverHref>
): TraceTarget | null => {
  if (!request) {
    return null;
  }
  const {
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
  const inDiscover = (href: string, discoverLabel: string): TraceTarget => ({
    href,
    icon: 'productDiscover',
    description: discoverLabel,
    testSubj: discoverTestSubj,
    ebt: DISCOVER_EBT,
  });

  // The app's own span is still there to read, e.g. a mobile request to an uninstrumented API.
  const spanHref = backendSpanCount === 0 && hasOwnSpan && toDiscoverHref(traceId, request);
  if (spanHref) {
    return inDiscover(spanHref, spanDiscoverDescription);
  }

  if (backendSpanCount === 0) {
    return apmHref ? { noBackend, testSubj: noBackendTestSubj } : null;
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
    return inDiscover(
      discoverHref,
      backendSpanCount === null ? description(null) : discoverDescription(backendSpanCount, reason)
    );
  }

  if (!apmHref) {
    return null;
  }
  return {
    href: apmHref,
    icon: 'chartWaterfall',
    description: description(backendSpanCount),
    testSubj: linkTestSubj,
    ebt: APM_EBT,
    waterfallRequest: request,
  };
};

/** A table row with the requests whose traces its Trace menu opens. */
interface WithSampleRequests {
  url?: string;
  method?: string;
  slowestRequest: SampleRequest | null;
  slowestFailedRequest: SampleRequest | null;
}

/**
 * A row's View trace menu: an item per sample request, labelled by which one it is, with the APM
 * or Discover icon of where it opens, so a touch user can tell them apart without a hover. Nothing
 * shows without a target.
 */
function RequestTracesMenu({
  traceAction,
  triggerId,
  url,
  method,
  slowestRequest,
  slowestFailedRequest,
  hasOwnSpan,
  propagationHelp,
}: WithSampleRequests & {
  hasOwnSpan: boolean;
  /** What to check when the trace has no backend span, after the likely causes. */
  propagationHelp: string;
  traceAction?: ReturnType<typeof useTraceFlyout>['traceAction'];
  triggerId?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const panelId = useGeneratedHtmlId({ prefix: 'requestTraces' });
  const toTraceHref = useTraceHref();
  const toDiscoverHref = useTraceDiscoverHref();
  const targets = (
    [
      ['slowest', slowestRequest],
      ['failed', slowestFailedRequest],
    ] as const
  ).flatMap(([kind, request]) => {
    const target = toTraceTarget(kind, request, hasOwnSpan, toTraceHref, toDiscoverHref);
    return target ? [{ kind, target }] : [];
  });
  if (targets.length === 0) {
    return null;
  }

  const close = () => setIsOpen(false);
  const items = targets.map(({ kind, target }) => {
    const { label } = TRACE_KINDS[kind];
    if ('noBackend' in target) {
      // Disabled, with the reason as its text, as a disabled item gets no hover or focus.
      return (
        <EuiContextMenuItem key={kind} icon="minusCircle" disabled data-test-subj={target.testSubj}>
          {label}
          <EuiText size="xs" color="subdued">
            {`${target.noBackend}. ${NO_BACKEND_REASONS} ${propagationHelp}`}
          </EuiText>
        </EuiContextMenuItem>
      );
    }
    const showTrace = traceAction?.(
      target.waterfallRequest && { ...target.waterfallRequest, url, method },
      target.href,
      triggerId
    );
    return (
      <EuiContextMenuItem
        key={kind}
        icon={target.icon}
        {...(showTrace ? {} : { href: target.href, target: '_blank' })}
        toolTipContent={target.description}
        aria-label={target.description}
        onClick={() => {
          close();
          showTrace?.();
        }}
        data-test-subj={target.testSubj}
        {...getEbtProps(target.ebt)}
      >
        {label}
      </EuiContextMenuItem>
    );
  });

  return (
    <EuiPopover
      id={panelId}
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="none"
      anchorPosition="downRight"
      aria-label={VIEW_TRACE}
      button={
        <EuiButtonEmpty
          id={triggerId}
          size="xs"
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((previous) => !previous)}
          data-test-subj="digitalExperienceNetworkTraceMenuButton"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_TRACE_MENU,
            element: NETWORK_EBT_ELEMENTS.TRACE_MENU,
          })}
        >
          {VIEW_TRACE}
        </EuiButtonEmpty>
      }
    >
      <EuiContextMenuPanel items={items} />
    </EuiPopover>
  );
}

/**
 * The Trace column's row action: the View trace menu of a group's slowest request and slowest
 * failed request, where the group has either.
 */
export const requestTraceActions = <T extends WithSampleRequests>({
  hasOwnSpan = false,
  traceAction,
  triggerId,
  urlOf,
  propagationHelp = CHECK_PROPAGATION,
}: {
  traceAction?: ReturnType<typeof useTraceFlyout>['traceAction'];
  triggerId?: (row: T) => string;
  /** The URL the waterfall's title names, for a row that has none of its own, e.g. a mobile one. */
  urlOf?: (row: T) => string | undefined;
  /** What to check when a trace has no backend span: the browser's, unless set. */
  propagationHelp?: string;
  /**
   * Whether the request's own span is worth opening without backend spans, e.g. a mobile app's
   * request to an uninstrumented API; the browser's tab keeps its marker.
   */
  hasOwnSpan?: boolean;
} = {}): Array<CustomItemAction<T>> => [
  {
    available: ({ slowestRequest, slowestFailedRequest }) =>
      slowestRequest !== null || slowestFailedRequest !== null,
    render: (row) => (
      <RequestTracesMenu
        {...row}
        url={urlOf?.(row) ?? row.url}
        propagationHelp={propagationHelp}
        traceAction={traceAction}
        triggerId={triggerId?.(row)}
        hasOwnSpan={hasOwnSpan}
      />
    ),
  },
];
