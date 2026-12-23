/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiBadgeGroup,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
} from '@elastic/eui';
import numeral from '@elastic/numeral';
import { i18n } from '@kbn/i18n';
import type { CreateSLOInput } from '@kbn/slo-schema';
import React from 'react';
import {
  BUDGETING_METHOD_OCCURRENCES,
  BUDGETING_METHOD_TIMESLICES,
  toDurationLabel,
  toIndicatorTypeLabel,
} from '../utils/slo/labels';

const TARGET_FORMAT = '0.[000]%';

interface Props {
  definition: CreateSLOInput;
}

const toTimeWindowLabel = ({ duration, type }: CreateSLOInput['timeWindow']): string =>
  type === 'rolling'
    ? i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.rollingTimeWindow', {
        defaultMessage: '{duration} rolling',
        values: { duration: toDurationLabel(duration) },
      })
    : i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.calendarAlignedTimeWindow', {
        defaultMessage: '{duration} calendar aligned',
        values: { duration: toDurationLabel(duration) },
      });

export function SloDefinitionSummary({ definition }: Props) {
  const { description, indicator, objective, timeWindow, budgetingMethod, groupBy, tags } =
    definition;
  const groupByFields = groupBy === undefined ? [] : [groupBy].flat();

  const items = [
    {
      title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.indicator', {
        defaultMessage: 'Indicator',
      }),
      description: toIndicatorTypeLabel(indicator.type),
    },
    {
      title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.objective', {
        defaultMessage: 'Objective',
      }),
      description: numeral(objective.target).format(TARGET_FORMAT),
    },
    {
      title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.timeWindow', {
        defaultMessage: 'Time window',
      }),
      description: toTimeWindowLabel(timeWindow),
    },
    {
      title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.budgetingMethod', {
        defaultMessage: 'Budgeting method',
      }),
      description:
        budgetingMethod === 'occurrences'
          ? BUDGETING_METHOD_OCCURRENCES
          : BUDGETING_METHOD_TIMESLICES,
    },
    ...(groupByFields.length > 0
      ? [
          {
            title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.groupBy', {
              defaultMessage: 'Group by',
            }),
            description: groupByFields.join(', '),
          },
        ]
      : []),
    ...(tags !== undefined && tags.length > 0
      ? [
          {
            title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.summary.tags', {
              defaultMessage: 'Tags',
            }),
            description: (
              <EuiBadgeGroup gutterSize="xs">
                {tags.map((tag) => (
                  <EuiBadge key={tag} color="hollow">
                    {tag}
                  </EuiBadge>
                ))}
              </EuiBadgeGroup>
            ),
          },
        ]
      : []),
  ];

  return (
    <EuiFlexGroup direction="column" gutterSize="s" data-test-subj="sloDefinitionSummary">
      {description.length > 0 && (
        <EuiFlexItem grow={false}>
          <EuiText size="s" color="subdued">
            {description}
          </EuiText>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiDescriptionList
          compressed
          type="column"
          columnWidths={[1, 2]}
          listItems={items}
          data-test-subj="sloDefinitionSummaryList"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
