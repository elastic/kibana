/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSpacer,
  EuiText,
  euiPaletteColorBlind,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { TraceSource } from '../../../hooks/use_trace_flyout';
import type {
  SessionRequest,
  SessionRequestPhases,
  SessionTimelineException,
} from '../../../../common/sessions';
import { useTraceFlyout } from '../../../hooks/use_trace_flyout';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  ERRORS_EBT_ELEMENTS,
  SESSIONS_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { formatBytes } from '../../../utils/format_bytes';
import { TraceHelp } from '../../../components/trace_help';
import { NOT_IN_APM_REASON } from '../../../utils/trace_messages';
import { formatElapsed } from '../utils/visit_activity';

const PHASES: ReadonlyArray<{ id: keyof SessionRequestPhases; label: string }> = [
  {
    id: 'queued',
    label: i18n.translate('xpack.digitalExperience.sessionDetail.request.queuedPhase', {
      defaultMessage: 'Queued',
    }),
  },
  {
    id: 'dns',
    label: i18n.translate('xpack.digitalExperience.sessionDetail.request.dnsPhase', {
      defaultMessage: 'DNS lookup',
    }),
  },
  {
    id: 'connect',
    label: i18n.translate('xpack.digitalExperience.sessionDetail.request.connectPhase', {
      defaultMessage: 'Connection',
    }),
  },
  {
    id: 'tls',
    label: i18n.translate('xpack.digitalExperience.sessionDetail.request.tlsPhase', {
      defaultMessage: 'TLS (part of the connection)',
    }),
  },
  {
    id: 'waiting',
    label: i18n.translate('xpack.digitalExperience.sessionDetail.request.waitingPhase', {
      defaultMessage: 'Waiting for the server',
    }),
  },
  {
    id: 'download',
    label: i18n.translate('xpack.digitalExperience.sessionDetail.request.downloadPhase', {
      defaultMessage: 'Download',
    }),
  },
];

const RESTRICTED_NOTE = i18n.translate(
  'xpack.digitalExperience.sessionDetail.request.restrictedNote',
  {
    defaultMessage:
      'The browser only reports when this cross-origin request started and ended: its server does not send the Timing-Allow-Origin header, so the phases and sizes are unknown.',
  }
);

const CACHED_NOTE = i18n.translate('xpack.digitalExperience.sessionDetail.request.cachedNote', {
  defaultMessage: 'Served from the browser cache, without going over the network.',
});

const NOT_TIMED_NOTE = i18n.translate(
  'xpack.digitalExperience.sessionDetail.request.notTimedNote',
  {
    defaultMessage:
      'This request has no resource timing, for example because it failed before a response, so only its duration is known.',
  }
);

const VIEW_TRACE_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.request.viewTraceLabel',
  { defaultMessage: 'View trace' }
);

const viewTraceWithBackendLabel = (backendSpanCount: number) =>
  i18n.translate('xpack.digitalExperience.sessionDetail.request.viewTraceWithBackendLabel', {
    defaultMessage: 'View trace ({count} backend {count, plural, one {span} other {spans}})',
    values: { count: backendSpanCount },
  });

const viewSpansInDiscoverLabel = (backendSpanCount: number) =>
  i18n.translate('xpack.digitalExperience.sessionDetail.request.viewSpansInDiscoverLabel', {
    defaultMessage:
      'View spans in Discover ({count} backend {count, plural, one {span} other {spans}})',
    values: { count: backendSpanCount },
  });

const VIEW_SPANS_IN_DISCOVER_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.request.viewSpansInDiscoverNoCountLabel',
  { defaultMessage: 'View spans in Discover' }
);

const NO_BACKEND_SPANS_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.request.noBackendSpansLabel',
  { defaultMessage: 'No backend spans in its trace.' }
);

const YES = i18n.translate('xpack.digitalExperience.sessionDetail.request.yes', {
  defaultMessage: 'Yes',
});

const UNCAUGHT_ERROR_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.frustration.uncaughtErrorLabel',
  { defaultMessage: 'Uncaught error' }
);

/** A bar of the request's phases, each as wide as its share of the duration. */
function PhaseBar({ phases }: { phases: SessionRequestPhases }) {
  const { euiTheme } = useEuiTheme();
  const palette = euiPaletteColorBlind();
  // TLS is part of the connection, so the bar shows the connection without it next to it.
  const segments = PHASES.map(({ id, label }, index) => ({
    id,
    label,
    color: palette[index % palette.length],
    value: id === 'connect' ? Math.max(0, phases.connect - phases.tls) : phases[id],
  })).filter(({ value }) => value > 0);
  const total = segments.reduce((sum, { value }) => sum + value, 0);
  if (total === 0) {
    return null;
  }
  return (
    <>
      <div
        css={css({
          display: 'flex',
          height: euiTheme.size.s,
          borderRadius: euiTheme.border.radius.small,
          overflow: 'hidden',
        })}
        role="img"
        aria-label={segments
          .map(({ label, value }) => `${label} ${formatElapsed(value)}`)
          .join(', ')}
      >
        {segments.map(({ id, color, value }) => (
          <span key={id} style={{ width: `${(value / total) * 100}%`, background: color }} />
        ))}
      </div>
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="m" wrap responsive={false}>
        {segments.map(({ id, label, color, value }) => (
          <EuiFlexItem key={id} grow={false}>
            <EuiText size="xs" color="subdued">
              <span
                aria-hidden={true}
                css={css({
                  display: 'inline-block',
                  width: euiTheme.size.s,
                  height: euiTheme.size.s,
                  borderRadius: euiTheme.border.radius.small,
                  marginRight: euiTheme.size.xs,
                })}
                style={{ background: color }}
              />
              {`${label} ${formatElapsed(value)}`}
            </EuiText>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </>
  );
}

/** What is known about one request: its URL, outcome, phases and sizes, and its trace. */
export function RequestDetails({
  request,
  offsetMs,
  typeLabel,
  traceHref,
  discoverTraceHref,
}: {
  request: SessionRequest;
  offsetMs: number;
  typeLabel: string;
  traceHref: string | undefined;
  /** Where to read the spans of the trace when APM can't open it; none where Discover is not. */
  discoverTraceHref?: string;
}) {
  const { euiTheme } = useEuiTheme();
  const note = request.cached
    ? CACHED_NOTE
    : request.timingWithheld
      ? RESTRICTED_NOTE
      : request.phases === null
        ? NOT_TIMED_NOTE
        : null;

  const items = [
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.request.typeLabel', {
        defaultMessage: 'Type',
      }),
      description: `${typeLabel} (${request.initiatorType})`,
    },
    ...(request.method || request.statusCode !== null
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.sessionDetail.request.responseLabel', {
              defaultMessage: 'Response',
            }),
            description: [
              request.method,
              request.statusCode ||
                (request.failed
                  ? i18n.translate('xpack.digitalExperience.sessionDetail.request.noResponse', {
                      defaultMessage: 'no response',
                    })
                  : null),
            ]
              .filter((part) => part !== null)
              .join(' '),
          },
        ]
      : []),
    {
      title: i18n.translate('xpack.digitalExperience.sessionDetail.request.timingLabel', {
        defaultMessage: 'Started at, took',
      }),
      description: `${formatElapsed(offsetMs)}, ${formatElapsed(request.durationMs)}`,
    },
    ...(request.transferSize !== null
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.sessionDetail.request.sizeLabel', {
              defaultMessage: 'Transferred (decoded)',
            }),
            description: `${formatBytes(request.transferSize)} (${formatBytes(
              request.decodedBodySize ?? 0
            )})`,
          },
        ]
      : []),
    ...(request.protocol
      ? [
          {
            title: i18n.translate('xpack.digitalExperience.sessionDetail.request.protocolLabel', {
              defaultMessage: 'Protocol',
            }),
            description: request.protocol,
          },
        ]
      : []),
    ...(request.renderBlocking
      ? [
          {
            title: i18n.translate(
              'xpack.digitalExperience.sessionDetail.request.renderBlockingLabel',
              { defaultMessage: 'Render-blocking' }
            ),
            description: YES,
          },
        ]
      : []),
  ];

  return (
    <div
      data-test-subj="digitalExperienceRequestDetails"
      css={css({
        padding: euiTheme.size.s,
        borderLeft: euiTheme.border.thick,
        background: euiTheme.colors.backgroundBaseSubdued,
      })}
    >
      <EuiCodeBlock fontSize="s" paddingSize="s" transparentBackground isCopyable>
        {request.url}
      </EuiCodeBlock>
      <EuiDescriptionList type="column" compressed listItems={items} />
      {request.phases && (
        <>
          <EuiSpacer size="s" />
          <PhaseBar phases={request.phases} />
        </>
      )}
      {note && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued">
            {note}
          </EuiText>
        </>
      )}
      <TraceLink
        href={traceHref}
        discoverHref={discoverTraceHref}
        source={request}
        openableInApm={request.openableInApm}
        data-test-subj="digitalExperienceRequestTraceLink"
      />
    </div>
  );
}

/**
 * The link to the trace of a request or an event, when there is one to open. A request whose trace
 * has no span of a backend service has nothing to open: it says so, and why, instead of linking to
 * a page of browser spans only. One whose backend has no transaction, which APM opens a trace by,
 * links to its spans in Discover. An unchecked trace keeps its APM link.
 */
export function TraceLink({
  href,
  discoverHref,
  source,
  occurrence = false,
  isEvent = occurrence,
  openableInApm,
  'data-test-subj': dataTestSubj,
}: {
  href: string | undefined;
  /** Where to read the spans of a trace APM can't open. */
  discoverHref?: string;
  /** The spans of other services in the trace, when they were counted. */
  source?: TraceSource;
  /** The trace is an error occurrence's. */
  occurrence?: boolean;
  /**
   * The trace is an error's or a frustration signal's, not a request's. Such a trace need not hold
   * a backend span, as the error may have been thrown by code that made no request, so none is not
   * counted as missing propagation: the link stays, to Discover where APM can't open the trace.
   */
  isEvent?: boolean;
  /** Whether APM can open the trace, when the spans were counted. */
  openableInApm?: boolean;
  'data-test-subj': string;
}) {
  const { traceAction, flyout } = useTraceFlyout();
  const backendSpanCount = source?.backendSpanCount ?? undefined;
  // An event with a trace of the browser alone has no backend span to count, and no help to give.
  const hasNoBackendSpan = backendSpanCount === 0 && isEvent;
  if (backendSpanCount === 0 && !isEvent) {
    if (!href) {
      return null;
    }
    return (
      <>
        <EuiSpacer size="s" />
        <div data-test-subj={`${dataTestSubj}NoBackend`}>
          <EuiText size="s">
            <EuiIcon type="minusCircle" size="s" aria-hidden={true} />{' '}
            <strong>{NO_BACKEND_SPANS_LABEL}</strong>
          </EuiText>
          <EuiSpacer size="xs" />
          <TraceHelp showReasons />
        </div>
      </>
    );
  }
  if (backendSpanCount !== undefined && openableInApm === false) {
    if (!discoverHref) {
      return null;
    }
    return (
      <>
        <EuiSpacer size="s" />
        <EuiButtonEmpty
          size="xs"
          iconType="productDiscover"
          href={discoverHref}
          flush="left"
          title={NOT_IN_APM_REASON}
          data-test-subj={`${dataTestSubj}Discover`}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
            element: SESSIONS_EBT_ELEMENTS.TRACE_DISCOVER_LINK,
          })}
        >
          {hasNoBackendSpan
            ? VIEW_SPANS_IN_DISCOVER_LABEL
            : viewSpansInDiscoverLabel(backendSpanCount)}
        </EuiButtonEmpty>
      </>
    );
  }
  if (!href) {
    return null;
  }
  const showTrace = traceAction(source, href);
  return (
    <>
      <EuiSpacer size="s" />
      <EuiButtonEmpty
        size="xs"
        iconType="chartWaterfall"
        {...(showTrace ? { onClick: showTrace } : { href })}
        flush="left"
        data-test-subj={dataTestSubj}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_TRACE,
          element: occurrence
            ? ERRORS_EBT_ELEMENTS.OCCURRENCE_TRACE
            : SESSIONS_EBT_ELEMENTS.TRACE_LINK,
        })}
      >
        {backendSpanCount === undefined || hasNoBackendSpan
          ? VIEW_TRACE_LABEL
          : viewTraceWithBackendLabel(backendSpanCount)}
      </EuiButtonEmpty>
      {flyout}
    </>
  );
}

const Stacktrace = ({ stacktrace }: { stacktrace: string }) => (
  <EuiCodeBlock
    data-test-subj="digitalExperienceErrorStacktrace"
    fontSize="s"
    paddingSize="s"
    overflowHeight={240}
    isCopyable
  >
    {stacktrace}
  </EuiCodeBlock>
);

/** The stack trace of an error, or why there is none, and its trace. */
export function ErrorDetails({
  stacktrace,
  trace,
}: {
  stacktrace: string | null;
  trace: React.ReactNode;
}) {
  return (
    <>
      {stacktrace ? (
        <Stacktrace stacktrace={stacktrace} />
      ) : (
        <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceErrorNoStacktrace">
          {i18n.translate('xpack.digitalExperience.sessionDetail.error.noStacktrace', {
            defaultMessage:
              'The browser reported no stack trace for this error, as for a rejected promise with a plain value.',
          })}
        </EuiText>
      )}
      {trace}
    </>
  );
}

/**
 * The uncaught exception behind a frustration signal, as an error click names it, and its trace.
 * The stack trace shows when the signal carries one; the exception's own event has it otherwise,
 * so its absence here needs no note.
 */
export function FrustrationDetails({
  exception,
  trace,
}: {
  exception: SessionTimelineException | null;
  trace: React.ReactNode;
}) {
  return (
    <div data-test-subj="digitalExperienceFrustrationDetails">
      {exception && (
        <EuiDescriptionList
          type="column"
          compressed
          data-test-subj="digitalExperienceFrustrationException"
          listItems={[
            {
              title: UNCAUGHT_ERROR_LABEL,
              description: [exception.type, exception.message].filter(Boolean).join(': '),
            },
          ]}
        />
      )}
      {exception?.stacktrace && (
        <>
          <EuiSpacer size="xs" />
          <Stacktrace stacktrace={exception.stacktrace} />
        </>
      )}
      {trace}
    </div>
  );
}
