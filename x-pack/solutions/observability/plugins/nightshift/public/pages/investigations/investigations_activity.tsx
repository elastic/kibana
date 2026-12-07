/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useState } from 'react';

export type ActivityView = 'heatmap' | 'bar';

const VIEW_STORAGE_KEY = 'nightshift.investigations.activityView';

const readStoredView = (): ActivityView => {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'bar' ? 'bar' : 'heatmap';
  } catch {
    return 'heatmap';
  }
};

/**
 * The chart view a person last picked, kept in their browser. The heatmap is the default: it
 * answers "how bad was the week, and when" at a glance. The bar chart is for picking a time range.
 */
export const useActivityView = (): [ActivityView, (view: ActivityView) => void] => {
  const [view, setView] = useState<ActivityView>(readStoredView);
  const update = useCallback((next: ActivityView) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Private windows and blocked storage just do not remember the choice.
    }
  }, []);
  return [view, update];
};

interface InvestigationsActivityProps {
  view: ActivityView;
  onViewChange: (view: ActivityView) => void;
  heatmap: React.ReactNode;
  bar: React.ReactNode;
}

/**
 * One panel for new investigations over time. The view switch sits in the panel's own header,
 * next to what it changes, so switching never moves the page and both views share one frame.
 */
export const InvestigationsActivity = ({
  view,
  onViewChange,
  heatmap,
  bar,
}: InvestigationsActivityProps) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiPanel
      hasBorder
      paddingSize="m"
      data-test-subj="nightshiftInvestigationsActivity"
      css={css`
        width: 100%;
        min-width: 0;
      `}
    >
      <EuiFlexGroup
        alignItems="flexStart"
        justifyContent="spaceBetween"
        gutterSize="m"
        responsive={false}
      >
        <EuiFlexItem grow>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <strong>
                  {i18n.translate('xpack.nightshift.investigationsActivity.title', {
                    defaultMessage: 'New investigations',
                  })}
                </strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj="nightshiftInvestigationsActivityBy"
              >
                {i18n.translate('xpack.nightshift.investigationsActivity.bySeverity', {
                  defaultMessage: 'by severity',
                })}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiIconTip
                type="question"
                color="subdued"
                aria-label={i18n.translate('xpack.nightshift.investigationsActivity.helpAria', {
                  defaultMessage: 'About this chart',
                })}
                content={i18n.translate('xpack.nightshift.investigationsActivity.help', {
                  defaultMessage:
                    'The number of new investigations opened in the selected time period, by severity.',
                })}
                anchorProps={{ 'data-test-subj': 'nightshiftInvestigationsActivityHelp' }}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap></EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            isIconOnly
            buttonSize="compressed"
            legend={i18n.translate('xpack.nightshift.investigationsActivity.viewLegend', {
              defaultMessage: 'Chart view',
            })}
            idSelected={view}
            options={[
              {
                id: 'heatmap',
                label: i18n.translate('xpack.nightshift.investigationsActivity.heatmap', {
                  defaultMessage: 'View heatmap',
                }),
                iconType: 'chartHeatmap',
                toolTipContent: i18n.translate(
                  'xpack.nightshift.investigationsActivity.heatmapTooltip',
                  { defaultMessage: 'View heatmap' }
                ),
                'data-test-subj': 'nightshiftInvestigationsChartHeatmap',
              },
              {
                id: 'bar',
                label: i18n.translate('xpack.nightshift.investigationsActivity.bar', {
                  defaultMessage: 'View trends',
                }),
                iconType: 'chartBarVerticalStack',
                toolTipContent: i18n.translate(
                  'xpack.nightshift.investigationsActivity.barTooltip',
                  { defaultMessage: 'View trends' }
                ),
                'data-test-subj': 'nightshiftInvestigationsChartBar',
              },
            ]}
            onChange={(id) => onViewChange(id as ActivityView)}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <div
        css={css`
          margin-top: ${euiTheme.size.s};
        `}
      >
        {view === 'heatmap' ? heatmap : bar}
      </div>
    </EuiPanel>
  );
};
