/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { withDefaultFormatters } from './default_formatters';
import { computeStageMetrics } from './funnel_metrics';
import type { FunnelChartProps } from './types';

const BAR_HEIGHT_PX = 40;
const LABEL_WIDTH_PX = 150;
const ACTIONS_WIDTH_PX = 150;
const MIN_BAR_PX = 2;
/** Bars shorter than this share of the longest hold their figures beside them, not inside. */
const INSIDE_LABEL_MIN_SHARE = 0.12;

/**
 * Stages as horizontal bars as long as their values, with the loss between two stages written
 * between them. Each stage shows its count and its share of the first stage and, from the second
 * on, its conversion from the stage before.
 */
export function FunnelChart({
  stages,
  onStageClick,
  renderStageActions,
  'data-test-subj': dataTestSubj = 'flowChartsFunnel',
  ...formatters
}: FunnelChartProps) {
  const { euiTheme } = useEuiTheme();
  const { formatValue, formatPercent } = withDefaultFormatters(formatters);
  const metrics = computeStageMetrics(stages);
  const longest = Math.max(1, ...metrics.map(({ value }) => value));

  return (
    <div data-test-subj={dataTestSubj}>
      {metrics.map((stage) => {
        const share = stage.value / longest;
        const figures = `${formatValue(stage.value)} • ${formatPercent(stage.shareOfFirst)}`;
        const ariaLabel =
          stage.index === 0
            ? i18n.translate('xpack.digitalExperience.flowCharts.funnel.firstStageAria', {
                defaultMessage: '{label}: {value}, the first stage',
                values: { label: stage.label, value: formatValue(stage.value) },
              })
            : i18n.translate('xpack.digitalExperience.flowCharts.funnel.stageAria', {
                defaultMessage:
                  '{label}: {value}, {share} of the first stage, {conversion} of the previous stage, {dropOff} lost',
                values: {
                  label: stage.label,
                  value: formatValue(stage.value),
                  share: formatPercent(stage.shareOfFirst),
                  conversion: formatPercent(stage.conversionFromPrevious),
                  dropOff: formatValue(stage.dropOff),
                },
              });
        const activate = () => onStageClick?.(stage.id);
        return (
          <React.Fragment key={stage.id}>
            {stage.index > 0 && (
              <EuiText
                size="xs"
                color="subdued"
                css={{
                  marginLeft: LABEL_WIDTH_PX + euiTheme.base,
                  padding: `${euiTheme.size.xxs} 0`,
                }}
                data-test-subj={`${dataTestSubj}DropOff-${stage.id}`}
              >
                {i18n.translate('xpack.digitalExperience.flowCharts.funnel.dropOff', {
                  defaultMessage: '↓ {dropOff} lost ({share}), {conversion} continue',
                  values: {
                    dropOff: formatValue(stage.dropOff),
                    share: formatPercent(stage.dropOffShare),
                    conversion: formatPercent(stage.conversionFromPrevious),
                  },
                })}
              </EuiText>
            )}
            <div
              css={{ display: 'flex', alignItems: 'center', gap: euiTheme.size.m }}
              data-test-subj={`${dataTestSubj}Stage-${stage.id}`}
            >
              <div
                role={onStageClick ? 'button' : 'group'}
                tabIndex={0}
                aria-label={ariaLabel}
                onClick={onStageClick ? activate : undefined}
                onKeyDown={(event) => {
                  if (onStageClick && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    activate();
                  }
                }}
                css={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: euiTheme.size.m,
                  flexGrow: 1,
                  minWidth: 0,
                  cursor: onStageClick ? 'pointer' : 'default',
                  borderRadius: euiTheme.border.radius.small,
                  '&:focus-visible': { outline: `2px solid ${euiTheme.colors.primary}` },
                }}
              >
                <EuiText
                  size="s"
                  css={{ width: LABEL_WIDTH_PX, flexShrink: 0, textAlign: 'right', fontWeight: 600 }}
                >
                  {stage.label}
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
                    {share > INSIDE_LABEL_MIN_SHARE && <strong>{figures}</strong>}
                  </div>
                  {share <= INSIDE_LABEL_MIN_SHARE && (
                    <strong
                      css={{
                        position: 'absolute',
                        left: `calc(${(share * 100).toFixed(2)}% + ${euiTheme.size.s})`,
                        top: 0,
                        lineHeight: `${BAR_HEIGHT_PX}px`,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {figures}
                    </strong>
                  )}
                </div>
              </div>
              <div css={{ width: ACTIONS_WIDTH_PX, flexShrink: 0 }}>
                {renderStageActions?.(stage)}
              </div>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}
