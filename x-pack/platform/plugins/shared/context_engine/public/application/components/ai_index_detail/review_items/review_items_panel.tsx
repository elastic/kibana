/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, EuiSkeletonText, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React from 'react';
import { useResolveReviewItem } from '../../../hooks/use_resolve_review_item';
import { useReviewItems } from '../../../hooks/use_review_items';
import { useReviewItemsAccess } from '../../../hooks/use_review_items_access';
import { getErrorMessage } from '../../../utils/get_error_message';
import { AiIndexDetailPanelDescription } from '../ai_index_detail_panel_description';
import { AiIndexDetailPanelEmptyState } from '../ai_index_detail_panel_empty_prompt';
import { ReviewItemCard } from './review_item_card';

interface ReviewItemsPanelProps {
  aiIndexId: string;
}

/** The changed values and conflicts of an AI index a person has to settle, by picking the fact to keep. */
export const ReviewItemsPanel = ({ aiIndexId }: ReviewItemsPanelProps) => {
  const { canResolve } = useReviewItemsAccess();
  const { items, total, isLoading, error } = useReviewItems(aiIndexId, { enabled: true });
  const { resolve, resolving } = useResolveReviewItem(aiIndexId);

  const content = (() => {
    if (isLoading) {
      return <EuiSkeletonText lines={3} data-test-subj="contextReviewItemsLoading" />;
    }
    if (error) {
      return (
        <KbnDangerCallout
          announceOnMount={false}
          title={
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.reviewItems.loadErrorTitle"
              defaultMessage="Unable to load review items"
            />
          }
          data-test-subj="contextReviewItemsError"
        >
          {getErrorMessage(error)}
        </KbnDangerCallout>
      );
    }
    if (items.length === 0) {
      return (
        <AiIndexDetailPanelEmptyState
          iconType="check"
          dataTestSubj="contextReviewItemsEmpty"
          message={
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.reviewItems.empty"
              defaultMessage="Nothing to review."
            />
          }
        />
      );
    }
    return (
      <>
        {total > items.length && (
          <>
            <EuiText size="xs" color="subdued" data-test-subj="contextReviewItemsShown">
              <FormattedMessage
                id="xpack.contextEngine.aiIndexDetail.reviewItems.shown"
                defaultMessage="Showing {shown} of {total} review items."
                values={{ shown: items.length, total }}
              />
            </EuiText>
            <EuiSpacer size="s" />
          </>
        )}
        {items.map((item, position) => (
          <React.Fragment key={item.id}>
            {position > 0 && <EuiSpacer size="m" />}
            <ReviewItemCard
              item={item}
              canResolve={canResolve}
              resolvingKeepId={resolving?.reviewItemId === item.id ? resolving.keepId : undefined}
              isBusy={resolving !== undefined}
              onKeep={(keepId) => resolve({ reviewItemId: item.id, keepId })}
            />
          </React.Fragment>
        ))}
      </>
    );
  })();

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextReviewItemsPanel">
      <EuiTitle size="xs">
        <h2>
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.reviewItems.title"
            defaultMessage="Review items"
          />
        </h2>
      </EuiTitle>
      <AiIndexDetailPanelDescription>
        <FormattedMessage
          id="xpack.contextEngine.aiIndexDetail.reviewItems.description"
          defaultMessage="Changed values and conflicts that memory maintenance did not settle on its own. Pick the fact to keep. The other facts are removed."
        />
      </AiIndexDetailPanelDescription>
      <EuiSpacer size="m" />
      {content}
    </EuiPanel>
  );
};
