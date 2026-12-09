/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { FlyoutFocus } from '../../common/ownership_urls';
import { useConnectedSources } from './connected_sources';
import { reviewReason, sourceKind, type ReviewItem } from './ownership_model';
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

const fieldLabel = (field: string) => FIELD_LABELS[field] ?? field;

/**
 * The cell's short label. One item keeps its own words ("Suggested owner: Kibana"); several say
 * how many and of what ("8 suggested services"), or "3 things to review" when they are mixed.
 */
export const reviewLabel = (items: readonly ReviewItem[], forTeam = false): string => {
  const count = items.length;
  const kinds = new Set(items.map(({ kind }) => kind));
  const kind = kinds.size === 1 ? items[0].kind : undefined;
  const isSuggestion = kind === 'suggested_service' || kind === 'new_service';
  if (count === 1 && !isSuggestion) {
    return reviewReason(items[0], fieldLabel, forTeam).text;
  }
  if (kind === 'suggested_service' || (kind === 'new_service' && forTeam)) {
    return i18n.translate('xpack.nightshift.ownershipPages.review.suggestedServices', {
      defaultMessage: '{count, plural, one {# suggested service} other {# suggested services}}',
      values: { count },
    });
  }
  if (kind === 'new_service') {
    return i18n.translate('xpack.nightshift.ownershipPages.review.suggestedOwners', {
      defaultMessage: '{count, plural, one {# suggested owner} other {# suggested owners}}',
      values: { count },
    });
  }
  if (kind === 'field') {
    return i18n.translate('xpack.nightshift.ownershipPages.review.valuesDiffer', {
      defaultMessage: '{count} values differ',
      values: { count },
    });
  }
  if (kind === 'owner_move') {
    return i18n.translate('xpack.nightshift.ownershipPages.review.ownerChanges', {
      defaultMessage: '{count} owner changes',
      values: { count },
    });
  }
  return i18n.translate('xpack.nightshift.ownershipPages.review.thingsToReview', {
    defaultMessage: '{count} things to review',
    values: { count },
  });
};

const sourceOf = (item: ReviewItem): string | undefined =>
  item.kind === 'field' || item.kind === 'owner_move' ? item.suggestion.source : item.source;

/** Where the flyout should land: always its Suggestions tab, where everything to review is. */
export const reviewFocus = (_items: readonly ReviewItem[], _forTeam: boolean): FlyoutFocus =>
  'suggestions';

/**
 * The tooltip: one short sentence, never a list. One item says its own reason with its source
 * ("Owner differs: Rootly says Payments"); several say how many, and from which sources.
 */
export const reviewTooltip = (
  items: readonly ReviewItem[],
  forTeam: boolean,
  sourceName: (source: string) => string
): string => {
  if (items.length === 1) {
    return reviewReason(items[0], fieldLabel, forTeam).detail;
  }
  const names = [
    ...new Set(
      items.flatMap((item) => {
        const source = sourceOf(item);
        const name = source ? sourceName(source) : undefined;
        return name ? [name] : [];
      })
    ),
  ];
  const label = reviewLabel(items, forTeam);
  if (names.length === 0) {
    return label;
  }
  return i18n.translate('xpack.nightshift.ownershipPages.review.tooltipFrom', {
    defaultMessage: '{label}, from {sources}',
    values: {
      label,
      sources:
        names.length <= 2
          ? names.join(' and ')
          : i18n.translate('xpack.nightshift.ownershipPages.review.manySources', {
              defaultMessage: '{count} sources',
              values: { count: names.length },
            }),
    },
  });
};

/**
 * The To review cell: a short one-line label with a one-sentence tooltip, and "Review", which
 * opens the team or service on the section where its suggestions are. Nothing is decided here.
 */
export const ReviewCell = ({
  items,
  onOpen,
  forTeam = false,
  testSubject,
}: {
  items: ReviewItem[];
  /** Opens the team or service it is about, on `focus`. */
  onOpen: (focus: FlyoutFocus) => void;
  /** On the Teams list a suggested service is the reason, not a suggested owner. */
  forTeam?: boolean;
  testSubject: string;
}) => {
  const { toConnector, resolve } = useConnectedSources();
  if (items.length === 0) {
    return <>—</>;
  }
  const label = reviewLabel(items, forTeam);
  const open = () => onOpen(reviewFocus(items, forTeam));
  const tooltip = reviewTooltip(items, forTeam, (source) => {
    const connector = toConnector(source);
    return connector ? resolve(connector).name : (sourceKind(source) ?? '');
  });

  // One line, always: the label is plain text that cuts off with an ellipsis; only Review is a
  // link, and it never shrinks, so the two cannot overlap.
  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      style={{ flexWrap: 'nowrap', minWidth: 0 }}
      data-test-subj={testSubject}
    >
      <EuiFlexItem grow={false} style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}>
        <EuiToolTip
          content={tooltip}
          anchorProps={{ style: { display: 'block', minWidth: 0, overflow: 'hidden' } }}
        >
          <EuiText
            size="s"
            color="warning"
            tabIndex={0}
            aria-label={tooltip}
            style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            data-test-subj={`${testSubject}Label`}
          >
            {label}
          </EuiText>
        </EuiToolTip>
      </EuiFlexItem>
      <EuiFlexItem grow={false} style={{ flex: 'none' }}>
        <EuiLink onClick={open} data-test-subj={`${testSubject}Review`}>
          {i18n.translate('xpack.nightshift.ownershipPages.reason.review', {
            defaultMessage: 'Review',
          })}
        </EuiLink>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
