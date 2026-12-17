/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiFlyout, EuiFlyoutHeader, EuiFlyoutBody, EuiTitle, EuiLink } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { TRACE_WATERFALL_EBT_ELEMENTS } from '@kbn/apm-ui-shared';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, DIGITAL_EXPERIENCE_EBT_ELEMENTS } from '../ebt_constants';
import { useKibanaServices } from './use_kibana_services';
import { traceTimeRange } from './use_trace_href';

export interface TraceSource {
  traceId: string | null;
  startTime: string;
  durationMs: number;
  backendSpanCount?: number | null;
}

export const useTraceFlyout = () => {
  const { apmShared } = useKibanaServices();
  const [selected, setSelected] = useState<{
    traceId: string;
    rangeFrom: string;
    rangeTo: string;
    href: string;
  }>();
  const traceAction = (source: TraceSource | undefined, href: string) => {
    if (!apmShared || !source?.traceId || !source.backendSpanCount) {
      return undefined;
    }
    const range = traceTimeRange(source);
    if (!range) {
      return undefined;
    }
    const { traceId } = source;
    return () => setSelected({ traceId, rangeFrom: range.from, rangeTo: range.to, href });
  };
  const flyout = selected && apmShared && (
    <EuiFlyout
      size="l"
      onClose={() => setSelected(undefined)}
      aria-label={selected.traceId}
      data-test-subj="digitalExperienceTraceFlyout"
    >
      <EuiFlyoutHeader>
        <EuiTitle size="s">
          <h2>{selected.traceId}</h2>
        </EuiTitle>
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
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <apmShared.TraceWaterfallWithFetching
          traceId={selected.traceId}
          rangeFrom={selected.rangeFrom}
          rangeTo={selected.rangeTo}
          ebt={{
            row: { element: TRACE_WATERFALL_EBT_ELEMENTS.FLYOUT_WATERFALL_ROW },
            errorBadge: { element: TRACE_WATERFALL_EBT_ELEMENTS.FLYOUT_WATERFALL_ERROR_BADGE },
            serviceBadge: { element: TRACE_WATERFALL_EBT_ELEMENTS.FLYOUT_WATERFALL_SERVICE_BADGE },
          }}
        />
      </EuiFlyoutBody>
    </EuiFlyout>
  );
  return { traceAction, flyout };
};
