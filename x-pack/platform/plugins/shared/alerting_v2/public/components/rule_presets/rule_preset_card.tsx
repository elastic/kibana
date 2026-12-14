/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiCard,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';

interface RulePresetCardProps {
  template: RuleTemplateResponse;
  indexPattern?: string;
  onSelect: () => void;
}

/** One template in the catalog: what it detects, and the data it detects it on. */
export const RulePresetCard: React.FC<RulePresetCardProps> = ({
  template,
  indexPattern,
  onSelect,
}) => {
  const { name, description, tags } = template.rule.metadata;

  return (
    <EuiCard
      layout="horizontal"
      display="plain"
      hasBorder={true}
      titleElement="h4"
      titleSize="xs"
      title={name}
      icon={<EuiIcon type="document" size="l" aria-hidden={true} />}
      onClick={onSelect}
      data-test-subj={`rulePresetCard-${template.id}`}
      description={description}
    >
      {indexPattern && (
        <EuiText size="xs" color="subdued">
          <FormattedMessage
            id="xpack.alertingV2.rulePresetCard.dataSource"
            defaultMessage="Looks at {indexPattern}"
            values={{
              indexPattern: <EuiCode>{indexPattern}</EuiCode>,
            }}
          />
        </EuiText>
      )}
      {tags && tags.length > 0 && (
        <>
          <EuiSpacer size="xs" />
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {tags.map((tag) => (
              <EuiFlexItem grow={false} key={tag}>
                <EuiBadge color="hollow">{tag}</EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </>
      )}
    </EuiCard>
  );
};
