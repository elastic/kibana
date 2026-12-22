/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  EuiCopy,
  EuiButtonEmpty,
  EuiBadge,
  EuiText,
  EuiFlexGroup,
  EuiSpacer,
  useGeneratedHtmlId,
  EuiFlyout,
  EuiFlyoutHeader,
  EuiTitle,
  EuiLink,
  useEuiTheme,
  useIsInManagedFlyout,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { TRACE_WATERFALL_EBT_ELEMENTS } from '@kbn/apm-ui-shared';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, DIGITAL_EXPERIENCE_EBT_ELEMENTS } from '../ebt_constants';
import { formatDurationMs } from '../utils/format_duration';
import { useKibanaServices } from './use_kibana_services';
import { traceTimeRange } from './use_trace_href';

export interface TraceSource {
  url?: string;
  method?: string | null;
  statusCode?: number | null;
  title?: string;
  traceId: string | null;
  startTime: string;
  durationMs: number;
  backendSpanCount?: number | null;
}

/** A path as it reads: `/orders/{id}` of an endpoint, not the `%7Bid%7D` a URL makes of it. */
const readable = (path: string) => {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
};

const traceTitle = ({ url, method, title }: TraceSource) => {
  if (!url)
    return (
      title ||
      i18n.translate('xpack.digitalExperience.trace.eventTitle', { defaultMessage: 'Event trace' })
    );
  const path = URL.canParse(url) ? new URL(url).pathname : url.split(/[?#]/)[0];
  return [method, readable(path)].filter(Boolean).join(' ');
};

export const useTraceFlyout = () => {
  const titleId = useGeneratedHtmlId({ prefix: 'traceTitle' });
  const { euiTheme } = useEuiTheme();
  const { apmShared } = useKibanaServices();
  // Opened from another flyout, it is the child of its session and fills what is left beside it.
  const isChild = useIsInManagedFlyout();
  const [selected, setSelected] = useState<{
    traceId: string;
    rangeFrom: string;
    rangeTo: string;
    href: string;
    source: TraceSource;
  }>();
  // The menu item unmounts on selection. Restore focus to its row button after the dialog closes.
  const returnTo = useRef<string>();
  useEffect(() => {
    if (!selected && returnTo.current) {
      const triggerId = returnTo.current;
      const frame = requestAnimationFrame(() => {
        document.getElementById(triggerId)?.focus();
        returnTo.current = undefined;
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [selected]);
  const traceAction = (source: TraceSource | undefined, href: string, triggerId?: string) => {
    if (!apmShared || !source?.traceId || !source.backendSpanCount) {
      return undefined;
    }
    const range = traceTimeRange(source);
    if (!range) {
      return undefined;
    }
    const { traceId } = source;
    return () => {
      returnTo.current = triggerId;
      setSelected({ source, traceId, rangeFrom: range.from, rangeTo: range.to, href });
    };
  };
  const flyout = selected && apmShared && (
    <EuiFlyout
      session="inherit"
      size={isChild ? 'fill' : 'l'}
      onClose={() => setSelected(undefined)}
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceTraceFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId} css={{ overflowWrap: 'anywhere' }}>
            {traceTitle(selected.source)}
          </h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
          {selected.source.url && (
            <>
              {Boolean(selected.source.statusCode) && (
                <EuiBadge color={(selected.source.statusCode ?? 0) >= 400 ? 'danger' : 'hollow'}>
                  {i18n.translate('xpack.digitalExperience.trace.httpStatus', {
                    defaultMessage: 'HTTP {code}',
                    values: { code: selected.source.statusCode },
                  })}
                </EuiBadge>
              )}
              <EuiText size="s">{formatDurationMs(selected.source.durationMs)}</EuiText>
            </>
          )}
          <EuiText size="s">
            {i18n.translate('xpack.digitalExperience.trace.backendSpans', {
              defaultMessage: '{count, plural, one {# backend span} other {# backend spans}}',
              values: { count: selected.source.backendSpanCount },
            })}
          </EuiText>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap>
          <EuiCopy textToCopy={selected.traceId}>
            {(copy) => (
              <EuiButtonEmpty
                size="xs"
                flush="left"
                iconType="copy"
                onClick={copy}
                title={selected.traceId}
                data-test-subj="digitalExperienceCopyTraceId"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_TRACE_ID,
                  element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.TRACE_ID,
                })}
              >
                {i18n.translate('xpack.digitalExperience.trace.copyId', {
                  defaultMessage: 'Copy trace ID ({id}…)',
                  values: { id: selected.traceId.slice(0, 8) },
                })}
              </EuiButtonEmpty>
            )}
          </EuiCopy>
          <EuiLink
            data-test-subj="digitalExperienceOpenInApmLink"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_TRACE,
              element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.OPEN_TRACE_IN_APM,
            })}
            href={selected.href}
          >
            {i18n.translate('xpack.digitalExperience.trace.openInApm', {
              defaultMessage: 'Open in APM',
            })}
          </EuiLink>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      {/*
        The waterfall scrolls its own rows, so it takes the height left under the header. An
        EuiFlyoutBody would scroll instead, and the rows past the first screen would not render.
      */}
      <div
        css={{
          display: 'flex',
          flexDirection: 'column',
          flex: '1 1 auto',
          minHeight: 0,
          padding: euiTheme.size.l,
        }}
        data-test-subj="digitalExperienceTraceFlyoutBody"
      >
        <apmShared.TraceWaterfallWithFetching
          traceId={selected.traceId}
          rangeFrom={selected.rangeFrom}
          rangeTo={selected.rangeTo}
          scrollStrategy="parent"
          ebt={{
            row: { element: TRACE_WATERFALL_EBT_ELEMENTS.FLYOUT_WATERFALL_ROW },
            errorBadge: { element: TRACE_WATERFALL_EBT_ELEMENTS.FLYOUT_WATERFALL_ERROR_BADGE },
            serviceBadge: { element: TRACE_WATERFALL_EBT_ELEMENTS.FLYOUT_WATERFALL_SERVICE_BADGE },
          }}
        />
      </div>
    </EuiFlyout>
  );
  return { traceAction, flyout };
};
