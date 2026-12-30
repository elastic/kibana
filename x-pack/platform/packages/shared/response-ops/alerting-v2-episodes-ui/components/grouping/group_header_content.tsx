/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiSkeletonText,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import {
  ALERT_GROUP_BY_PRESET,
  getGroupByFieldLabel,
  type AlertGroupNode,
} from '../../utils/alert_grouping';
import { EpisodeSourceDisplay } from '../episodes_table_cell_renderers';
import {
  ALERTS_GROUP_BY_UNGROUPED_TOOLTIP,
  getAlertsGroupFieldPrefix,
  getAlertsGroupNullTooltip,
} from '../translations';
import { AlertingEpisodeGroupingTags } from './alerting_episode_grouping_tags';

export type CachedRule = FindRulesResponse['items'][number];

const SHORT_RULE_ID_LENGTH = 7;

export interface GroupHeaderContentProps {
  node: AlertGroupNode;
  showFieldPrefix: boolean;
  isLoadingRules: boolean;
  rulesCache: Record<string, CachedRule>;
  sourceDataViewsByRule?: Map<string, DataView>;
}

export const GroupHeaderContent = ({
  node,
  showFieldPrefix,
  isLoadingRules,
  rulesCache,
  sourceDataViewsByRule,
}: GroupHeaderContentProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  const titleCss = css`
    font-weight: ${euiTheme.font.weight.semiBold};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-inline-size: 100%;
  `;

  const fieldLabel = getGroupByFieldLabel(node.field);

  const renderValue = () => {
    if (node.isNullGroup) {
      return (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <span css={titleCss} data-test-subj="alertsNullGroupTitle">
              {node.label}
            </span>
          </EuiFlexItem>
          <EuiFlexItem grow={false} data-test-subj="alertsNullGroupIcon">
            <EuiIconTip content={getAlertsGroupNullTooltip(fieldLabel)} position="right" />
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    }

    if (node.isUngrouped) {
      return (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <span css={titleCss} data-test-subj="alertsUngroupedTitle">
              {node.label}
            </span>
          </EuiFlexItem>
          <EuiFlexItem grow={false} data-test-subj="alertsUngroupedIcon">
            <EuiIconTip content={ALERTS_GROUP_BY_UNGROUPED_TOOLTIP} position="right" />
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    }

    if (node.field === ALERT_GROUP_BY_PRESET.GROUP && node.groupingFields?.length) {
      return (
        <AlertingEpisodeGroupingTags
          fields={node.groupingFields}
          data={node.groupingData ?? {}}
          dataView={
            node.representativeRuleId
              ? sourceDataViewsByRule?.get(node.representativeRuleId)
              : undefined
          }
          data-test-subj="alertsGroupHeaderGroupingTags"
        />
      );
    }

    if (node.field === ALERT_GROUP_BY_PRESET.SOURCE && node.sourceMeta) {
      return (
        <EpisodeSourceDisplay
          sourceId={node.sourceMeta.sourceId}
          connectorSource={node.sourceMeta.connectorSource}
        />
      );
    }

    if (
      node.field === ALERT_GROUP_BY_PRESET.RULE &&
      isLoadingRules &&
      node.ruleId &&
      !Object.hasOwn(rulesCache, node.ruleId) &&
      node.label === node.ruleId.slice(0, SHORT_RULE_ID_LENGTH)
    ) {
      return (
        <div
          data-test-subj="alertsRuleGroupLoading"
          css={css`
            min-inline-size: 120px;
          `}
        >
          <EuiSkeletonText lines={1} />
        </div>
      );
    }

    return (
      <span
        css={titleCss}
        title={node.label}
        data-test-subj={
          node.field === ALERT_GROUP_BY_PRESET.RULE
            ? 'alertsRuleGroupTitle'
            : 'alertsCustomFieldGroupTitle'
        }
      >
        {node.label}
      </span>
    );
  };

  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      css={css`
        min-inline-size: 0;
        overflow: hidden;
      `}
    >
      {showFieldPrefix ? (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            <span data-test-subj="alertsGroupFieldPrefix">
              {getAlertsGroupFieldPrefix(fieldLabel)}
            </span>
          </EuiText>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        grow={false}
        css={css`
          min-inline-size: 0;
        `}
      >
        {renderValue()}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
