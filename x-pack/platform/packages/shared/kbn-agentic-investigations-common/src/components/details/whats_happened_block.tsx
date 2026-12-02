/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiSkeletonText } from '@elastic/eui';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import {
  FLYOUT_GROUPED_ATTACHMENTS_ORDER,
  GroupedAttachmentsSection,
  selectGroupedAttachments,
} from '../grouped_attachments';
import type { FlyoutGroupedAttachmentsRegistry } from '../grouped_attachments';
import { DetailsBlock } from './detail_block';
import { DETAILS_FLYOUT_LABELS } from './translations';
import { firstParagraph } from '../../utils/to_plain_summary';
import { TimeAwareMarkdown } from '../markdown_time/time_aware_markdown';

export interface WhatsHappenedBlockProps {
  summary?: string;
  attachments: VersionedAttachment[] | undefined;
  groupedAttachments: FlyoutGroupedAttachmentsRegistry;
  /** While true and there is no summary yet, the block shows a skeleton instead of vanishing. */
  isLoading?: boolean;
}

/**
 * The summary and the grouped attachments card. Renders nothing when there is neither, unless the
 * summary is still loading.
 */
export const WhatsHappenedBlock = memo<WhatsHappenedBlockProps>(
  ({ summary, attachments, groupedAttachments, isLoading = false }) => {
    const [expanded, setExpanded] = useState(false);

    const hasAttachments = useMemo(
      () =>
        selectGroupedAttachments(attachments, groupedAttachments, FLYOUT_GROUPED_ATTACHMENTS_ORDER)
          .length > 0,
      [attachments, groupedAttachments]
    );

    const trimmedSummary = summary?.trim();
    const leadParagraph = useMemo(
      () => (trimmedSummary ? firstParagraph(trimmedSummary) : undefined),
      [trimmedSummary]
    );
    const isCondensed = leadParagraph !== undefined && leadParagraph !== trimmedSummary;
    const displayedSummary = isCondensed && !expanded ? leadParagraph : summary;

    const showSkeleton = isLoading && !summary;

    if (!summary && !hasAttachments && !showSkeleton) {
      return null;
    }

    return (
      <DetailsBlock title={DETAILS_FLYOUT_LABELS.sections.overview}>
        {summary && (
          <TimeAwareMarkdown textSize="s" color="subdued">
            {displayedSummary ?? ''}
          </TimeAwareMarkdown>
        )}
        {showSkeleton && (
          <EuiSkeletonText
            lines={2}
            size="s"
            isLoading
            contentAriaLabel={DETAILS_FLYOUT_LABELS.sections.overview}
            data-test-subj="investigationOverviewSummarySkeleton"
          />
        )}
        {isCondensed && (
          <div>
            <EuiButtonEmpty size="s" flush="left" onClick={() => setExpanded((prev) => !prev)}>
              {expanded
                ? DETAILS_FLYOUT_LABELS.overview.showLess
                : DETAILS_FLYOUT_LABELS.overview.showMore}
            </EuiButtonEmpty>
          </div>
        )}
        <GroupedAttachmentsSection
          attachments={attachments}
          registry={groupedAttachments}
          order={FLYOUT_GROUPED_ATTACHMENTS_ORDER}
        />
      </DetailsBlock>
    );
  }
);

WhatsHappenedBlock.displayName = 'WhatsHappenedBlock';
