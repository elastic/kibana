/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { AlertRuleSummary } from '../../../common/types/alerts';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../ebt_constants';
import { useAlertingRuleHrefOf } from '../../hooks/use_alerting_rule_href';

export function DisabledRules({
  rules,
}: {
  rules: ReadonlyArray<Pick<AlertRuleSummary, 'id' | 'name'>>;
}) {
  const ruleHrefOf = useAlertingRuleHrefOf();
  return (
    <>
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.digitalExperience.recommendations.reviewHeading', {
            defaultMessage: 'Disabled rules',
          })}
        </h3>
      </EuiTitle>
      {rules.map((rule) => {
        const href = ruleHrefOf(rule.id);
        return (
          <React.Fragment key={rule.id}>
            <EuiSpacer size="s" />
            <EuiPanel hasBorder paddingSize="m">
              <EuiFlexGroup gutterSize="m" alignItems="center" wrap>
                <EuiFlexItem>
                  <EuiText size="s">
                    <strong>{rule.name}</strong>
                  </EuiText>
                  <EuiText size="xs" color="subdued">
                    {i18n.translate('xpack.digitalExperience.recommendations.disabledRule', {
                      defaultMessage: 'This rule is disabled. Turn it back on to restore coverage.',
                    })}
                  </EuiText>
                </EuiFlexItem>
                {href && (
                  <EuiFlexItem grow={false}>
                    <EuiLink
                      data-test-subj="digitalExperienceReviewRule"
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ALL,
                        element: 'digital_experience_review_rule',
                      })}
                      href={href}
                      target="_blank"
                      external
                    >
                      {i18n.translate('xpack.digitalExperience.recommendations.reviewLink', {
                        defaultMessage: 'Review rule',
                      })}
                    </EuiLink>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiPanel>
          </React.Fragment>
        );
      })}
      <EuiSpacer size="m" />
    </>
  );
}
