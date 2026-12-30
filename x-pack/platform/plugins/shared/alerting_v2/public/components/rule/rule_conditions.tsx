/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiCodeBlock, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { RULE_KIND_LABELS } from '@kbn/alerting-v2-constants';
import {
  getBreachEsqlQuery,
  getRootEsqlQuery,
  hasBreachCondition,
  noDataStrategy,
} from '@kbn/alerting-v2-schemas';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { formatDuration } from '../../utils/format_duration';
import {
  EMPTY_VALUE,
  formatAlertDelay,
  formatNoDataStrategy,
  formatRecoveryDelay,
  formatRecoveryStrategy,
  getQueryOverflowHeight,
  getRecoverEsqlSegment,
} from '../../utils/rule_display';
import { RuleDetailsTable } from './rule_details_table';
import type { RuleSummaryData } from './types';

export interface RuleConditionsProps {
  rule: RuleSummaryData;
  /**
   * `'full'` (default) shows the rule description above the query blocks.
   * `'summary'` omits it because the About card already shows the description.
   */
  variant?: 'full' | 'summary';
}

const ConditionQueryBlock = ({
  title,
  query,
  'data-test-subj': dataTestSubj,
}: {
  title: string;
  query: string;
  'data-test-subj': string;
}) => (
  <>
    <EuiTitle size="xxs">
      <h3>{title}</h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    <EuiCodeBlock
      language="esql"
      isCopyable
      paddingSize="s"
      overflowHeight={getQueryOverflowHeight(query)}
      data-test-subj={dataTestSubj}
    >
      {query || EMPTY_VALUE}
    </EuiCodeBlock>
  </>
);

export const RuleConditions: React.FC<RuleConditionsProps> = ({ rule, variant = 'full' }) => {
  const isAlertKind = rule.kind === 'alert';
  const isSummary = variant === 'summary';
  const dataSource = getIndexPatternFromESQLQuery(getRootEsqlQuery(rule.query)) || EMPTY_VALUE;
  const recoveryCondition = getRecoverEsqlSegment(rule.recovery);
  const reasonTemplate = rule.reason?.template;
  const { base, breach } = rule.query;
  // A signal breaches on nothing, so a segment is part of the single query it
  // runs rather than a condition of its own.
  const baseQuery = isAlertKind ? base : getBreachEsqlQuery(rule.query);
  const alertCondition = isAlertKind && hasBreachCondition(breach) ? breach.segment : undefined;

  const conditionItems = [
    {
      title: i18n.translate('xpack.alertingV2.ruleDetails.dataSource', {
        defaultMessage: 'Data source',
      }),
      description: dataSource,
      'data-test-subj': 'alertingV2RuleDetailsDataSource',
    },
    {
      title: i18n.translate('xpack.alertingV2.ruleDetails.groupKey', {
        defaultMessage: 'Group key',
      }),
      description: rule.grouping?.fields?.length ? rule.grouping.fields.join(', ') : EMPTY_VALUE,
      'data-test-subj': 'alertingV2RuleDetailsGroupBy',
    },
    ...(isAlertKind
      ? [
          {
            title: i18n.translate('xpack.alertingV2.ruleDetails.reasonTemplate', {
              defaultMessage: 'Reason template',
            }),
            description: reasonTemplate ? <span dir="auto">{reasonTemplate}</span> : EMPTY_VALUE,
            'data-test-subj': 'alertingV2RuleDetailsReason',
          },
        ]
      : []),
    {
      title: i18n.translate('xpack.alertingV2.ruleDetails.timeField', {
        defaultMessage: 'Time field',
      }),
      description: rule.time_field ?? EMPTY_VALUE,
      'data-test-subj': 'alertingV2RuleDetailsTimeField',
    },
    {
      title: i18n.translate('xpack.alertingV2.ruleDetails.schedule', {
        defaultMessage: 'Schedule',
      }),
      description: i18n.translate('xpack.alertingV2.ruleDetails.scheduleValue', {
        defaultMessage: 'Every {interval}',
        values: { interval: formatDuration(rule.schedule.every) },
      }),
      'data-test-subj': 'alertingV2RuleDetailsSchedule',
    },
    {
      title: i18n.translate('xpack.alertingV2.ruleDetails.lookback', {
        defaultMessage: 'Lookback',
      }),
      description: rule.schedule.lookback ? formatDuration(rule.schedule.lookback) : EMPTY_VALUE,
      'data-test-subj': 'alertingV2RuleDetailsLookback',
    },
    {
      title: i18n.translate('xpack.alertingV2.ruleDetails.kind', {
        defaultMessage: 'Outcome',
      }),
      description: RULE_KIND_LABELS[rule.kind] ?? rule.kind,
      'data-test-subj': 'alertingV2RuleDetailsKind',
    },
    ...(isAlertKind
      ? [
          {
            title: i18n.translate('xpack.alertingV2.ruleDetails.alertDelay', {
              defaultMessage: 'Alert delay',
            }),
            description: formatAlertDelay(rule.state_transition),
            'data-test-subj': 'alertingV2RuleDetailsAlertDelay',
          },
          {
            title: i18n.translate('xpack.alertingV2.ruleDetails.recovery', {
              defaultMessage: 'Recovery',
            }),
            description: formatRecoveryStrategy(rule.recovery?.strategy),
            'data-test-subj': 'alertingV2RuleDetailsRecovery',
          },
          {
            title: i18n.translate('xpack.alertingV2.ruleDetails.recoveryCondition', {
              defaultMessage: 'Recovery condition',
            }),
            description: recoveryCondition ? null : EMPTY_VALUE,
            'data-test-subj': 'alertingV2RuleDetailsRecoveryCondition',
            fullWidthContent: recoveryCondition ? (
              <EuiCodeBlock
                language="esql"
                isCopyable
                paddingSize="s"
                overflowHeight={getQueryOverflowHeight(recoveryCondition)}
                data-test-subj="alertingV2RuleDetailsRecoveryConditionQuery"
              >
                {recoveryCondition}
              </EuiCodeBlock>
            ) : null,
          },
          {
            title: i18n.translate('xpack.alertingV2.ruleDetails.recoveryDelay', {
              defaultMessage: 'Recovery delay',
            }),
            description: formatRecoveryDelay(rule.state_transition),
            'data-test-subj': 'alertingV2RuleDetailsRecoveryDelay',
          },
          {
            title: i18n.translate('xpack.alertingV2.ruleDetails.noDataBehavior', {
              defaultMessage: 'No data behavior',
            }),
            description: formatNoDataStrategy(rule.no_data?.strategy ?? noDataStrategy.ignore),
            'data-test-subj': 'alertingV2RuleDetailsNoDataStrategy',
          },
        ]
      : []),
  ];

  const description = isSummary ? undefined : rule.metadata.description;

  return (
    <>
      {description && (
        <>
          <EuiText size="s" data-test-subj="ruleConditionsDescription">
            <p>{description}</p>
          </EuiText>
          <EuiSpacer size="m" />
        </>
      )}
      <ConditionQueryBlock
        title={i18n.translate('xpack.alertingV2.ruleDetails.baseQueryTitle', {
          defaultMessage: 'Base query',
        })}
        query={baseQuery}
        data-test-subj="alertingV2RuleDetailsBaseQuery"
      />
      {alertCondition ? (
        <>
          <EuiSpacer size="m" />
          <ConditionQueryBlock
            title={i18n.translate('xpack.alertingV2.ruleDetails.alertConditionTitle', {
              defaultMessage: 'Alert condition',
            })}
            query={alertCondition}
            data-test-subj="alertingV2RuleDetailsAlertCondition"
          />
        </>
      ) : null}

      <EuiSpacer size="s" />

      <RuleDetailsTable items={conditionItems} />
    </>
  );
};
