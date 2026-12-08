/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  formatPercentageParts,
  formatRateParts,
} from '../../../services/unit_stats_client/format_stats';
import type { SourceFailedView } from '../../../services/unit_stats_client/types';
import { StatCell } from '../../stream_detail_overview/stat_cell';
import {
  getSourceFailureClasses,
  getSourceFailureSubtitle,
  hasSourceFailures,
} from './source_failures';

/**
 * The failed requests of a source at a glance, for the Map popover: for each class that has
 * failures, its name, its percentage and its rate, and the likely cause. It reads what the Map has
 * loaded, so it sends no request of its own. It renders nothing when nothing failed.
 */
export function SourceFailurePopoverSummary({
  failed,
  minutes,
  dataTestSubj = 'streamsSourceFailurePopoverSummary',
}: {
  failed: SourceFailedView;
  /** How many minutes the figures cover. */
  minutes: number;
  dataTestSubj?: string;
}) {
  const { euiTheme } = useEuiTheme();
  if (!hasSourceFailures(failed)) return null;

  return (
    <div
      data-test-subj={dataTestSubj}
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.m};
      `}
    >
      <div>
        <EuiTitle size="xxs">
          <h4>
            {i18n.translate('xpack.streams.unitStats.sourceFailures.popoverTitle', {
              defaultMessage: 'Request failures',
            })}
          </h4>
        </EuiTitle>
        <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}Subtitle`}>
          {getSourceFailureSubtitle(minutes)}
        </EuiText>
      </div>
      {getSourceFailureClasses(failed).map(({ key, title, cause, failure }) => {
        const percentage = formatPercentageParts(failure.percentage);
        const rate = formatRateParts(failure.rate);

        return (
          <div key={key} data-test-subj={`${dataTestSubj}${key}`}>
            <EuiText size="s">
              <strong>{title}</strong>
            </EuiText>
            <EuiFlexGroup gutterSize="l" responsive={false} wrap={false}>
              <StatCell
                title={i18n.translate('xpack.streams.unitStats.sourceFailures.percentage', {
                  defaultMessage: 'Percentage',
                })}
                value={percentage.value}
                unit={percentage.unit === '' ? undefined : percentage.unit}
                data-test-subj={`${dataTestSubj}${key}Percentage`}
              />
              <StatCell
                title={i18n.translate('xpack.streams.unitStats.sourceFailures.rate', {
                  defaultMessage: 'Rate',
                })}
                value={rate.value}
                unit={rate.unit === '' ? undefined : rate.unit}
                data-test-subj={`${dataTestSubj}${key}Rate`}
              />
            </EuiFlexGroup>
            <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}${key}Cause`}>
              {cause}
            </EuiText>
          </div>
        );
      })}
    </div>
  );
}
