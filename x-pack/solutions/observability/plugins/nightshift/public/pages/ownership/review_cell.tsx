/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { reviewReason, type ReviewItem, type ReviewReason } from './ownership_model';
import { FIELD_LABELS } from './to_confirm';

export const NEEDS_REVIEW_TOOLTIP_SERVICES = i18n.translate(
  'xpack.nightshift.ownershipPages.needsReviewTooltipServices',
  {
    defaultMessage:
      'Services with a suggested owner or a value that differs from a source. Services with no owner are under Unowned.',
  }
);

export const NEEDS_REVIEW_TOOLTIP_TEAMS = i18n.translate(
  'xpack.nightshift.ownershipPages.needsReviewTooltipTeams',
  {
    defaultMessage: 'Teams with a suggested service, or a value that differs from a source.',
  }
);

/**
 * The reason a row needs review and what to do about it: the first reason with Accept or Review,
 * and "+N more" that opens the record when there are several. Nothing for a row with none.
 */
export const ReviewCell = ({
  items,
  canManage,
  onAccept,
  onOpen,
  forTeam = false,
  testSubject,
}: {
  items: ReviewItem[];
  canManage: boolean;
  onAccept: (reason: ReviewReason) => void;
  onOpen: () => void;
  /** On the Teams list a suggested service is the reason, not a suggested owner. */
  forTeam?: boolean;
  testSubject: string;
}) => {
  if (items.length === 0) {
    return <>—</>;
  }
  const reasons = items.map((item) =>
    reviewReason(item, (field) => FIELD_LABELS[field] ?? field, forTeam)
  );
  const reason = reasons[0];
  // One line, always: a short label that cuts off with an ellipsis, a compact action, "+N".
  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      style={{ flexWrap: 'nowrap', minWidth: 0 }}
      data-test-subj={testSubject}
    >
      <EuiFlexItem style={{ minWidth: 0 }}>
        <EuiToolTip
          content={reason.detail}
          anchorProps={{ style: { display: 'block', minWidth: 0 } }}
        >
          <EuiText
            size="s"
            color="warning"
            tabIndex={0}
            data-test-subj={`${testSubject}Label`}
            style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {reason.text}
          </EuiText>
        </EuiToolTip>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        {reason.action === 'accept' && canManage ? (
          <EuiLink onClick={() => onAccept(reason)} data-test-subj={`${testSubject}Accept`}>
            {i18n.translate('xpack.nightshift.ownershipPages.reason.accept', {
              defaultMessage: 'Accept',
            })}
          </EuiLink>
        ) : (
          <EuiLink onClick={onOpen} data-test-subj={`${testSubject}Review`}>
            {i18n.translate('xpack.nightshift.ownershipPages.reason.review', {
              defaultMessage: 'Review',
            })}
          </EuiLink>
        )}
      </EuiFlexItem>
      {reasons.length > 1 ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={reasons.map(({ detail }) => (
              <div key={detail}>{detail}</div>
            ))}
          >
            <EuiLink onClick={onOpen} data-test-subj={`${testSubject}More`}>
              {`+${reasons.length - 1}`}
            </EuiLink>
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
