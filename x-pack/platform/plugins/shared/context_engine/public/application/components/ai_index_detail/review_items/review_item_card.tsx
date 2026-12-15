/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import type {
  ReviewItemCandidate,
  ReviewItemHttp,
} from '../../../../../common/http_api/review_items';
import { KiFormattedDate } from '../../ki/shared/ki_formatted_date';

const contentStyle = css({ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });
const factStyle = css({ minWidth: 0 });

const KIND_LABELS: Readonly<Record<ReviewItemHttp['kind'], string>> = {
  changed: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.kind.changed', {
    defaultMessage: 'Changed value',
  }),
  conflict: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.kind.conflict', {
    defaultMessage: 'Conflict',
  }),
};

const missingPrivilegesTooltip = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.reviewItems.missingPrivilegesTooltip',
  {
    defaultMessage:
      'You need the Proposed Actions and Context Engine write privileges to resolve review items.',
  }
);

export interface ReviewItemCardProps {
  item: ReviewItemHttp;
  canResolve: boolean;
  /** The fact of this review item a pick keeps, while that pick is being applied. */
  resolvingKeepId: string | undefined;
  /** A pick is being applied, for this review item or another. */
  isBusy: boolean;
  onKeep: (keepId: string) => void;
}

interface FactPanelProps extends Omit<ReviewItemCardProps, 'item'> {
  fact: ReviewItemCandidate;
  isSuggested: boolean;
  suggestedContent: string | undefined;
  isPending: boolean;
}

const FactPanel = ({
  fact,
  isSuggested,
  suggestedContent,
  isPending,
  canResolve,
  resolvingKeepId,
  isBusy,
  onKeep,
}: FactPanelProps) => {
  const keepButton = (
    <EuiButton
      size="s"
      fill={isSuggested}
      isLoading={resolvingKeepId === fact.id}
      isDisabled={!canResolve || !isPending || isBusy}
      onClick={() => onKeep(fact.id)}
      data-test-subj={`contextReviewItemKeep-${fact.id}`}
    >
      <FormattedMessage
        id="xpack.contextEngine.aiIndexDetail.reviewItems.keepButton"
        defaultMessage="Keep this fact"
      />
    </EuiButton>
  );

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={`contextReviewItemFact-${fact.id}`}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false} css={factStyle}>
          <EuiTitle size="xxs">
            <h4>{fact.title}</h4>
          </EuiTitle>
        </EuiFlexItem>
        {isSuggested && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="success" data-test-subj="contextReviewItemSuggested">
              <FormattedMessage
                id="xpack.contextEngine.aiIndexDetail.reviewItems.suggestedBadge"
                defaultMessage="Suggested"
              />
            </EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {fact.updated_at !== undefined && (
        <EuiText size="xs" color="subdued">
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.reviewItems.updated"
            defaultMessage="Updated {time}"
            values={{ time: <KiFormattedDate value={fact.updated_at} /> }}
          />
        </EuiText>
      )}
      {fact.content !== undefined && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" css={contentStyle}>
            {fact.content}
          </EuiText>
        </>
      )}
      {isSuggested && suggestedContent !== undefined && suggestedContent !== fact.content && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued">
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.reviewItems.suggestedContent"
              defaultMessage="Keeping this fact changes it to:"
            />
          </EuiText>
          <EuiText size="s" css={contentStyle} data-test-subj="contextReviewItemSuggestedContent">
            {suggestedContent}
          </EuiText>
        </>
      )}
      <EuiSpacer size="m" />
      {canResolve ? (
        keepButton
      ) : (
        <EuiToolTip content={missingPrivilegesTooltip}>{keepButton}</EuiToolTip>
      )}
    </EuiPanel>
  );
};

/** The facts memory maintenance could not settle, with a button to keep either one. */
export const ReviewItemCard = ({ item, ...resolveProps }: ReviewItemCardProps) => (
  <EuiPanel hasBorder paddingSize="m" data-test-subj={`contextReviewItem-${item.id}`}>
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        <EuiBadge color={item.kind === 'conflict' ? 'warning' : 'hollow'}>
          {KIND_LABELS[item.kind]}
        </EuiBadge>
      </EuiFlexItem>
      {item.status === 'resolving' && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="primary" data-test-subj="contextReviewItemResolving">
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.reviewItems.resolvingBadge"
              defaultMessage="Being applied"
            />
          </EuiBadge>
        </EuiFlexItem>
      )}
      {item.status === 'outdated' && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="default" data-test-subj="contextReviewItemOutdated">
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.reviewItems.outdatedBadge"
              defaultMessage="Outdated"
            />
          </EuiBadge>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
    <EuiSpacer size="s" />
    <EuiText size="s">
      <p>{item.reason}</p>
    </EuiText>
    {item.status === 'outdated' && (
      <EuiText size="xs" color="subdued">
        <p>
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.reviewItems.outdatedHelp"
            defaultMessage="A fact changed or was removed after this was put up for review. Memory maintenance looks at it again on its next run."
          />
        </p>
      </EuiText>
    )}
    <EuiSpacer size="m" />
    <EuiFlexGroup gutterSize="m">
      {item.items.map((fact) => (
        <EuiFlexItem key={fact.id} css={factStyle}>
          <FactPanel
            fact={fact}
            isSuggested={fact.id === item.suggested_id}
            suggestedContent={item.suggested_content}
            isPending={item.status === 'pending'}
            {...resolveProps}
          />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  </EuiPanel>
);
