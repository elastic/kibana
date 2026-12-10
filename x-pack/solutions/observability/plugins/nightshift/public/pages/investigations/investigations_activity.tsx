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
import React from 'react';
import type { InvestigationsGroupBy } from '../../data/investigations/investigations_url';

interface InvestigationsActivityProps {
  groupBy: InvestigationsGroupBy;
  onGroupByChange: (groupBy: InvestigationsGroupBy) => void;
  heatmap: React.ReactNode;
}

/**
 * The panel above the table: new investigations over time as a heatmap, grouped by severity or
 * by service.
 */
export const InvestigationsActivity = ({
  groupBy,
  onGroupByChange,
  heatmap,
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
                {groupBy === 'service'
                  ? i18n.translate('xpack.nightshift.investigationsActivity.byService', {
                      defaultMessage: 'by service',
                    })
                  : i18n.translate('xpack.nightshift.investigationsActivity.bySeverity', {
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
                content={
                  groupBy === 'service'
                    ? i18n.translate('xpack.nightshift.investigationsActivity.helpService', {
                        defaultMessage:
                          'New investigations opened in the selected time period, by service. The redder a square, the more severe its worst investigation.',
                      })
                    : i18n.translate('xpack.nightshift.investigationsActivity.help', {
                        defaultMessage:
                          'The number of new investigations opened in the selected time period, by severity.',
                      })
                }
                anchorProps={{ 'data-test-subj': 'nightshiftInvestigationsActivityHelp' }}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.nightshift.investigationsActivity.groupBy', {
                  defaultMessage: 'Group by',
                })}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonGroup
                buttonSize="compressed"
                legend={i18n.translate('xpack.nightshift.investigationsActivity.groupByLegend', {
                  defaultMessage: 'Group the chart by',
                })}
                idSelected={groupBy}
                options={[
                  {
                    id: 'severity',
                    label: i18n.translate('xpack.nightshift.investigationsActivity.groupSeverity', {
                      defaultMessage: 'Severity',
                    }),
                    'data-test-subj': 'nightshiftInvestigationsGroupSeverity',
                  },
                  {
                    id: 'service',
                    label: i18n.translate('xpack.nightshift.investigationsActivity.groupService', {
                      defaultMessage: 'Service',
                    }),
                    'data-test-subj': 'nightshiftInvestigationsGroupService',
                  },
                ]}
                onChange={(id) => onGroupByChange(id as InvestigationsGroupBy)}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <div
        css={css`
          margin-top: ${euiTheme.size.s};
        `}
      >
        {heatmap}
      </div>
    </EuiPanel>
  );
};
