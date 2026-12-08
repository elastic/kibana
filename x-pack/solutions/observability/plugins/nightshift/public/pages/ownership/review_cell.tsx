/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { ago } from './freshness';
import { reviewReason, sourceKind, type ReviewItem } from './ownership_model';
import { FIELD_LABELS, asyncAnswersFor } from './to_confirm';
import { useRunDecisions } from './use_run_decisions';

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
  if (items.length === 1) {
    return reviewReason(items[0], fieldLabel, forTeam).text;
  }
  const count = items.length;
  const kinds = new Set(items.map(({ kind }) => kind));
  const kind = kinds.size === 1 ? items[0].kind : undefined;
  if (kind === 'suggested_service' || (kind === 'new_service' && forTeam)) {
    return i18n.translate('xpack.nightshift.ownershipPages.review.suggestedServices', {
      defaultMessage: '{count} suggested services',
      values: { count },
    });
  }
  if (kind === 'new_service') {
    return i18n.translate('xpack.nightshift.ownershipPages.review.suggestedOwners', {
      defaultMessage: '{count} suggested owners',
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

/** "Accept all" is offered only when every item is the same kind of decision. */
export const canAcceptAll = (items: readonly ReviewItem[]): boolean =>
  items.length > 1 && new Set(items.map(({ kind }) => kind)).size === 1;

const sourceOf = (item: ReviewItem): string | undefined =>
  item.kind === 'field' || item.kind === 'owner_move' ? item.suggestion.source : item.source;

const URL_IN_TEXT = /https?:\/\/[^\s)]+/;

/** Both values of a difference, side by side: what we have, and what the source says. */
const BothValues = ({
  current,
  suggested,
  source,
}: {
  current?: string;
  suggested: string;
  source: string;
}) => (
  <EuiFlexGroup gutterSize="m" responsive={false} data-test-subj="nightshiftReviewBothValues">
    <EuiFlexItem>
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.nightshift.ownershipPages.review.now', { defaultMessage: 'Now' })}
      </EuiText>
      <EuiText size="s">{current || '—'}</EuiText>
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.nightshift.ownershipPages.review.sourceSays', {
          defaultMessage: '{source} says',
          values: { source },
        })}
      </EuiText>
      <EuiText size="s">
        <strong>{suggested}</strong>
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** One pending item in the popover: what, from where (with its evidence), when, and its answers. */
const ReviewPopoverItem = ({
  item,
  forTeam,
  canManage,
  onDone,
  testSubject,
}: {
  item: ReviewItem;
  forTeam: boolean;
  canManage: boolean;
  onDone: (item: ReviewItem, answer: 'yes' | 'no') => Promise<void>;
  testSubject: string;
}) => {
  const { toConnector, resolve } = useConnectedSources();
  const [busy, setBusy] = useState<'yes' | 'no'>();
  const actions = useOwnershipApiActions();
  const answers = asyncAnswersFor(item, actions);
  const source = sourceOf(item);
  const connector = source ? toConnector(source) : undefined;
  const sourceName = connector ? resolve(connector).name : sourceKind(source);
  const evidenceUrl =
    item.kind === 'field' || item.kind === 'owner_move'
      ? item.suggestion.evidence?.match(URL_IN_TEXT)?.[0]
      : undefined;
  const seenAt =
    item.kind === 'field' || item.kind === 'owner_move' ? item.suggestion.seen_at : undefined;
  const answer = async (which: 'yes' | 'no') => {
    setBusy(which);
    try {
      await onDone(item, which);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <div data-test-subj={`${testSubject}Item-${item.key}`}>
      <EuiText size="s">
        <strong>{reviewReason(item, fieldLabel, forTeam).text}</strong>
      </EuiText>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        {sourceName ? (
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon
                  type={connector ? resolve(connector).icon : 'document'}
                  size="s"
                  aria-hidden
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued" data-test-subj={`${testSubject}Source`}>
                  {sourceName}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        ) : null}
        {seenAt ? (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {ago(seenAt)}
            </EuiText>
          </EuiFlexItem>
        ) : null}
        {evidenceUrl ? (
          <EuiFlexItem grow={false}>
            <EuiLink
              href={evidenceUrl}
              target="_blank"
              external
              data-test-subj={`${testSubject}Evidence`}
            >
              {i18n.translate('xpack.nightshift.ownershipPages.review.viewIn', {
                defaultMessage: 'View in {source}',
                values: { source: sourceName ?? '' },
              })}
            </EuiLink>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {item.kind === 'field' ? (
        <BothValues
          current={item.current}
          suggested={item.suggestion.value}
          source={sourceName ?? ''}
        />
      ) : item.kind === 'owner_move' ? (
        <BothValues current={item.from} suggested={item.to} source={sourceName ?? ''} />
      ) : null}
      {canManage ? (
        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              isLoading={busy === 'yes'}
              isDisabled={busy !== undefined}
              onClick={() => answer('yes')}
              data-test-subj={`${testSubject}Yes`}
            >
              {answers.yes.label}
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              isLoading={busy === 'no'}
              isDisabled={busy !== undefined}
              onClick={() => answer('no')}
              data-test-subj={`${testSubject}No`}
            >
              {answers.no.label}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
    </div>
  );
};

/**
 * The To review cell: a short one-line label and "Review", never an Accept you can't see. Review
 * opens a popover with every pending item, each with its source, evidence, time and answers.
 */
export const ReviewCell = ({
  items,
  canManage,
  onOpen,
  forTeam = false,
  testSubject,
}: {
  items: ReviewItem[];
  canManage: boolean;
  /** Opens the team or service it is about. */
  onOpen: () => void;
  /** On the Teams list a suggested service is the reason, not a suggested owner. */
  forTeam?: boolean;
  testSubject: string;
}) => {
  const { toasts } = useKibana().services.notifications;
  const actions = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const [isOpen, setIsOpen] = useState(false);
  // Answered here, before the list refetches, so the label and count change at once.
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const pending = items.filter(({ key }) => !handled.has(key));
  if (pending.length === 0) {
    return <>—</>;
  }
  const label = reviewLabel(pending, forTeam);
  const details = pending.map((item) => reviewReason(item, fieldLabel, forTeam).detail);

  const markHandled = (done: ReviewItem[]) => {
    const next = new Set([...handled, ...done.map(({ key }) => key)]);
    setHandled(next);
    if (items.every(({ key }) => next.has(key))) {
      setIsOpen(false);
    }
  };
  const answerOne = async (item: ReviewItem, which: 'yes' | 'no') => {
    const answer = asyncAnswersFor(item, actions)[which];
    try {
      await answer.run();
    } catch {
      // The write's own toast says what failed; the item stays.
      return;
    }
    toasts.addSuccess({
      title: `${answer.label}: ${reviewReason(item, fieldLabel, forTeam).text}`,
    });
    markHandled([item]);
  };
  const acceptAll = async () => {
    const done: ReviewItem[] = [];
    await runDecisions(
      pending,
      async (item) => {
        await asyncAnswersFor(item, actions).yes.run();
        done.push(item);
      },
      (count) =>
        i18n.translate('xpack.nightshift.ownershipPages.review.acceptedAll', {
          defaultMessage: 'Accepted {count, plural, one {# item} other {# items}}',
          values: { count },
        })
    );
    markHandled(done);
  };

  // One line, always: a short label that cuts off with an ellipsis, then Review.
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
          content={details.map((detail, index) => (
            <div key={`${detail}-${index}`}>{detail}</div>
          ))}
          anchorProps={{ style: { display: 'block', minWidth: 0 } }}
        >
          <EuiText
            size="s"
            color="warning"
            tabIndex={0}
            data-test-subj={`${testSubject}Label`}
            style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {label}
          </EuiText>
        </EuiToolTip>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiPopover
          isOpen={isOpen}
          closePopover={() => setIsOpen(false)}
          anchorPosition="downRight"
          panelPaddingSize="s"
          panelStyle={{ maxInlineSize: 420 }}
          aria-label={label}
          button={
            <EuiLink
              onClick={() => setIsOpen((open) => !open)}
              data-test-subj={`${testSubject}Review`}
            >
              {i18n.translate('xpack.nightshift.ownershipPages.reason.review', {
                defaultMessage: 'Review',
              })}
            </EuiLink>
          }
        >
          <div data-test-subj={`${testSubject}Popover`}>
            <EuiPopoverTitle paddingSize="s">{label}</EuiPopoverTitle>
            <div style={{ maxBlockSize: 360, overflowY: 'auto' }}>
              {pending.map((item, index) => (
                <React.Fragment key={item.key}>
                  {index > 0 ? <EuiHorizontalRule margin="s" /> : null}
                  <ReviewPopoverItem
                    item={item}
                    forTeam={forTeam}
                    canManage={canManage}
                    onDone={answerOne}
                    testSubject={`${testSubject}Popover`}
                  />
                </React.Fragment>
              ))}
            </div>
            <EuiPopoverFooter paddingSize="s">
              <EuiFlexGroup gutterSize="s" justifyContent="spaceBetween" responsive={false}>
                <EuiFlexItem grow={false}>
                  {canManage && canAcceptAll(pending) ? (
                    <EuiButton
                      size="s"
                      fill
                      onClick={acceptAll}
                      data-test-subj={`${testSubject}AcceptAll`}
                    >
                      {i18n.translate('xpack.nightshift.ownershipPages.review.acceptAll', {
                        defaultMessage: 'Accept all',
                      })}
                    </EuiButton>
                  ) : null}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    onClick={() => {
                      setIsOpen(false);
                      onOpen();
                    }}
                    data-test-subj={`${testSubject}Open`}
                  >
                    {forTeam
                      ? i18n.translate('xpack.nightshift.ownershipPages.review.openTeam', {
                          defaultMessage: 'Open team',
                        })
                      : i18n.translate('xpack.nightshift.ownershipPages.review.openService', {
                          defaultMessage: 'Open service',
                        })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPopoverFooter>
          </div>
        </EuiPopover>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
