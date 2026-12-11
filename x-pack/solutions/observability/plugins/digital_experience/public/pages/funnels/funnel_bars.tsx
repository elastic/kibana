/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { FunnelStepStats } from '../../../common/funnel';
import { useFormatters } from '../../hooks/use_formatters';

const BAR_HEIGHT_PX = 40;
const LABEL_WIDTH_PX = 150;
const MIN_BAR_PX = 2;

/**
 * The steps as bars as long as the sessions that completed them, so that the narrowing between two
 * bars is the drop-off, with the share of the first step and of the previous one on each bar.
 */
export function FunnelBars({ steps }: { steps: FunnelStepStats[] }) {
  const { euiTheme } = useEuiTheme();
  const { formatNumber, formatPercent } = useFormatters();
  const most = Math.max(1, ...steps.map(({ sessions }) => sessions));

  return (
    <div data-test-subj="digitalExperienceFunnelBars">
      {steps.map((step, index) => {
        const share = step.sessions / most;
        return (
          <div
            key={`${index}-${step.value}`}
            css={{
              display: 'flex',
              alignItems: 'center',
              gap: euiTheme.size.m,
              marginBottom: euiTheme.size.xs,
            }}
            data-test-subj={`digitalExperienceFunnelBar-${index}`}
          >
            <EuiText
              size="s"
              css={{ width: LABEL_WIDTH_PX, flexShrink: 0, textAlign: 'right', fontWeight: 600 }}
            >
              {index + 1}. {step.label}
            </EuiText>
            <div
              css={{
                flexGrow: 1,
                height: BAR_HEIGHT_PX,
                background: euiTheme.colors.backgroundBaseSubdued,
                borderRadius: euiTheme.border.radius.small,
                position: 'relative',
              }}
            >
              <div
                css={{
                  width: `max(${(share * 100).toFixed(2)}%, ${MIN_BAR_PX}px)`,
                  height: '100%',
                  background: euiTheme.colors.vis.euiColorVis1,
                  borderRadius: euiTheme.border.radius.small,
                  display: 'flex',
                  alignItems: 'center',
                  paddingInline: euiTheme.size.s,
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                  color: euiTheme.colors.plainDark,
                }}
              >
                {share > 0.12 && (
                  <strong>
                    {formatNumber(step.sessions)} • {formatPercent(step.conversionFromStart)}
                  </strong>
                )}
              </div>
              {share <= 0.12 && (
                <span
                  css={{
                    position: 'absolute',
                    left: `calc(${(share * 100).toFixed(2)}% + ${euiTheme.size.s})`,
                    top: 0,
                    lineHeight: `${BAR_HEIGHT_PX}px`,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <strong>
                    {formatNumber(step.sessions)} • {formatPercent(step.conversionFromStart)}
                  </strong>
                </span>
              )}
            </div>
            <EuiText
              size="xs"
              color={index === 0 ? 'subdued' : 'default'}
              css={{ width: 120, flexShrink: 0 }}
            >
              {index === 0
                ? i18n.translate('xpack.digitalExperience.funnels.entry', {
                    defaultMessage: 'Entered the funnel',
                  })
                : i18n.translate('xpack.digitalExperience.funnels.fromPrevious', {
                    defaultMessage: '{share} of the previous step',
                    values: { share: formatPercent(step.conversionFromPrevious) },
                  })}
            </EuiText>
          </div>
        );
      })}
    </div>
  );
}
