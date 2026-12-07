/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiBadge, EuiBadgeGroup, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

const MAX_VISIBLE = 3;

/** The evidence line for a tag (`"<tag> <- <source>"`), without the tag. */
const evidenceFor = (tag: string, evidence: string[] | undefined): string | undefined =>
  evidence?.find((line) => line.startsWith(`${tag} <- `))?.slice(tag.length + 4);

interface TagBadgesProps {
  tags?: string[];
  /** Tags Nightshift is not sure of: click to confirm, the cross dismisses. */
  suggestedTags?: string[];
  evidence?: string[];
  onConfirm?: (tag: string) => void;
  onDismiss?: (tag: string) => void;
}

/** Tags as stored (`team:search`). Nothing at all when there are none. */
export const TagBadges = ({
  tags = [],
  suggestedTags = [],
  evidence,
  onConfirm,
  onDismiss,
}: TagBadgesProps) => {
  if (tags.length === 0 && suggestedTags.length === 0) {
    return null;
  }
  const visible = tags.slice(0, MAX_VISIBLE);
  const hidden = tags.slice(MAX_VISIBLE);
  return (
    <EuiBadgeGroup gutterSize="xs" data-test-subj="nightshiftTagBadges">
      {visible.map((tag) => {
        const source = evidenceFor(tag, evidence);
        const badge = (
          <EuiBadge color="hollow" data-test-subj={`nightshiftTag-${tag}`}>
            {tag}
          </EuiBadge>
        );
        return source ? (
          <EuiToolTip key={tag} content={source}>
            {badge}
          </EuiToolTip>
        ) : (
          <React.Fragment key={tag}>{badge}</React.Fragment>
        );
      })}
      {hidden.length > 0 ? (
        <EuiToolTip content={hidden.join(', ')}>
          <EuiBadge color="hollow" tabIndex={0}>{`+${hidden.length}`}</EuiBadge>
        </EuiToolTip>
      ) : null}
      {suggestedTags.map((tag) => (
        <EuiToolTip
          key={`suggested-${tag}`}
          content={[
            evidenceFor(tag, evidence),
            i18n.translate('xpack.nightshift.tags.suggestedHint', {
              defaultMessage: 'Suggested. Click to add, or use the cross to dismiss.',
            }),
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <EuiBadge
            color="hollow"
            css={css`
              border-style: dashed;
            `}
            data-test-subj={`nightshiftSuggestedTag-${tag}`}
            onClick={() => onConfirm?.(tag)}
            onClickAriaLabel={i18n.translate('xpack.nightshift.tags.confirmAria', {
              defaultMessage: 'Add suggested tag {tag}',
              values: { tag },
            })}
            iconType="cross"
            iconSide="right"
            iconOnClick={() => onDismiss?.(tag)}
            iconOnClickAriaLabel={i18n.translate('xpack.nightshift.tags.dismissAria', {
              defaultMessage: 'Dismiss suggested tag {tag}',
              values: { tag },
            })}
          >
            {tag}
          </EuiBadge>
        </EuiToolTip>
      ))}
    </EuiBadgeGroup>
  );
};
