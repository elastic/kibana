/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { NeedsReviewItem } from './needs_review';
import { MockBadge } from '../components/agent_status_badges';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.needsReview';

const TITLE = i18n.translate(`${ID}.title`, { defaultMessage: 'Needs review' });
const SUBTITLE = i18n.translate(`${ID}.subtitle`, {
  defaultMessage:
    'Up to five actions with a policy finding or an open high or critical alert, newest first. Each opens its action.',
});
const NOTHING = i18n.translate(`${ID}.nothing`, {
  defaultMessage: 'No action has a policy finding or an open high or critical alert.',
});
const OPEN = i18n.translate(`${ID}.open`, { defaultMessage: 'Open the action' });
const FINDING = i18n.translate(`${ID}.finding`, { defaultMessage: 'Policy finding' });
const ALERT = i18n.translate(`${ID}.alert`, { defaultMessage: 'Security alert' });

export const NEEDS_REVIEW_TEST_ID = 'aiSecurityNeedsReview';

export const NeedsReviewPanel = ({
  items,
  onOpen,
}: {
  items: readonly NeedsReviewItem[];
  onOpen: (item: NeedsReviewItem) => void;
}) => (
  <EuiPanel hasBorder paddingSize="m" data-test-subj={NEEDS_REVIEW_TEST_ID}>
    <EuiTitle size="xs">
      <h3>{TITLE}</h3>
    </EuiTitle>
    <EuiText size="xs" color="subdued">
      {SUBTITLE}
    </EuiText>
    {items.length === 0 && (
      <EuiText size="s" color="subdued">
        {NOTHING}
      </EuiText>
    )}
    {items.map((item) => (
      <EuiFlexGroup
        key={item.key}
        gutterSize="s"
        alignItems="center"
        responsive={false}
        css={{ paddingTop: 8 }}
        data-test-subj="aiSecurityNeedsReviewItem"
      >
        <EuiFlexItem grow={false}>
          <EuiBadge color={item.kind === 'finding' ? 'primary' : 'danger'}>
            {item.kind === 'finding' ? FINDING : ALERT}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{item.title}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued">
            {[item.when ? new Date(item.when).toLocaleString() : undefined, item.detail]
              .filter(Boolean)
              .join(' · ')}
          </EuiText>
        </EuiFlexItem>
        {item.isMock && (
          <EuiFlexItem grow={false}>
            <MockBadge />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiLink onClick={() => onOpen(item)} data-test-subj="aiSecurityNeedsReviewOpen">
            {OPEN}
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
    ))}
  </EuiPanel>
);
