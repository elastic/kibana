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
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useOwnershipApiActions, type Decision } from '../../data/ownership/use_ownership_api';
import type { ReviewItem } from './ownership_model';

export const FIELD_LABELS: Record<string, string> = {
  slack_channel: i18n.translate('xpack.nightshift.ownershipPages.field.slack', {
    defaultMessage: 'Slack',
  }),
  pagerduty: i18n.translate('xpack.nightshift.ownershipPages.field.pagerduty', {
    defaultMessage: 'PagerDuty',
  }),
  email: i18n.translate('xpack.nightshift.ownershipPages.field.email', {
    defaultMessage: 'Email',
  }),
  fallback_team: i18n.translate('xpack.nightshift.ownershipPages.field.fallback', {
    defaultMessage: 'Fallback',
  }),
  owner: i18n.translate('xpack.nightshift.ownershipPages.field.owner', {
    defaultMessage: 'Owner',
  }),
  kind: i18n.translate('xpack.nightshift.ownershipPages.field.kind', {
    defaultMessage: 'Kind',
  }),
  telemetry_names: i18n.translate('xpack.nightshift.ownershipPages.field.telemetry', {
    defaultMessage: 'Telemetry name',
  }),
};

const NONE = i18n.translate('xpack.nightshift.ownershipPages.none', { defaultMessage: 'none' });

/** The sentence for an item, e.g. "Slack #checkout-alerts → #checkout-oncall". */
export const describeReviewItem = (item: ReviewItem, showService = true): string => {
  switch (item.kind) {
    case 'field': {
      const field = FIELD_LABELS[item.field] ?? item.field;
      const prefix = item.entity === 'service' && showService ? `${item.id}: ` : '';
      return `${prefix}${field} ${item.current || NONE} → ${item.suggestion.value}`;
    }
    case 'owner_move':
      return i18n.translate('xpack.nightshift.ownershipPages.review.move', {
        defaultMessage: '{service}: owner {from} → {to}',
        values: { service: item.service, from: item.from || NONE, to: item.to },
      });
    case 'new_service':
      return showService
        ? i18n.translate('xpack.nightshift.ownershipPages.review.newService', {
            defaultMessage: 'New service {service}',
            values: { service: item.service },
          })
        : i18n.translate('xpack.nightshift.ownershipPages.review.suggestedOwner', {
            defaultMessage: 'Owner {team}',
            values: { team: item.teamName },
          });
    case 'suggested_service':
      return i18n.translate('xpack.nightshift.ownershipPages.review.suggestedService', {
        defaultMessage: 'New service {service}',
        values: { service: item.service },
      });
  }
};

/** Where the item came from, and the evidence when a source sent some. */
export const describeOrigin = (item: ReviewItem): string | undefined => {
  if (item.kind === 'field' || item.kind === 'owner_move') {
    const { source, evidence } = item.suggestion;
    return evidence ? `${source} · ${evidence}` : source;
  }
  return item.source;
};

const LABELS = {
  update: i18n.translate('xpack.nightshift.ownershipPages.review.update', {
    defaultMessage: 'Update',
  }),
  keepCurrent: i18n.translate('xpack.nightshift.ownershipPages.review.keepCurrent', {
    defaultMessage: 'Keep current',
  }),
  move: i18n.translate('xpack.nightshift.ownershipPages.review.moveButton', {
    defaultMessage: 'Move',
  }),
  keep: i18n.translate('xpack.nightshift.ownershipPages.review.keep', { defaultMessage: 'Keep' }),
  accept: i18n.translate('xpack.nightshift.ownershipPages.review.accept', {
    defaultMessage: 'Accept',
  }),
  dismiss: i18n.translate('xpack.nightshift.ownershipPages.review.dismiss', {
    defaultMessage: 'Dismiss',
  }),
};

type Actions = ReturnType<typeof useOwnershipApiActions>;
type DecisionActions = Pick<
  Actions,
  'acceptTeam' | 'dismissTeam' | 'acceptService' | 'dismissService'
>;
/** What every accept and dismiss route hook has in common, whatever record it returns. */
interface DecisionMutation {
  mutate: (decision: Decision) => void;
  mutateAsync: (decision: Decision) => Promise<unknown>;
}
interface Answer<R> {
  label: string;
  run: () => R;
}

/** The two answers to an item, made with `call` (fire and forget, or awaited). */
const answersWith = <R,>(
  item: ReviewItem,
  actions: DecisionActions,
  call: (mutation: DecisionMutation, decision: Decision) => R
): { yes: Answer<R>; no: Answer<R> } => {
  const service = (decision: Decision) => ({
    accept: () => call(actions.acceptService, decision),
    dismiss: () => call(actions.dismissService, decision),
  });
  switch (item.kind) {
    case 'field': {
      const decision = { id: item.id, suggestion_id: item.suggestion.id };
      const calls =
        item.entity === 'team'
          ? {
              accept: () => call(actions.acceptTeam, decision),
              dismiss: () => call(actions.dismissTeam, decision),
            }
          : service(decision);
      return {
        yes: { label: LABELS.update, run: calls.accept },
        no: { label: LABELS.keepCurrent, run: calls.dismiss },
      };
    }
    case 'owner_move': {
      const calls = service({ id: item.service, suggestion_id: item.suggestion.id });
      return {
        yes: { label: LABELS.move, run: calls.accept },
        no: { label: LABELS.keep, run: calls.dismiss },
      };
    }
    case 'new_service': {
      const calls = service({ id: item.service, team: item.team });
      return {
        yes: { label: LABELS.accept, run: calls.accept },
        no: { label: LABELS.dismiss, run: calls.dismiss },
      };
    }
    case 'suggested_service': {
      const calls = service({ id: item.service });
      return {
        yes: { label: LABELS.accept, run: calls.accept },
        no: { label: LABELS.dismiss, run: calls.dismiss },
      };
    }
  }
};

/** The two answers to an item and the calls they make; every answer is an accept or a dismiss. */
export const answersFor = (
  item: ReviewItem,
  actions: DecisionActions
): { yes: Answer<void>; no: Answer<void> } =>
  answersWith(item, actions, (mutation, decision) => mutation.mutate(decision));

/** The same answers, awaited, for places that update a count and say so when the call is done. */
export const asyncAnswersFor = (
  item: ReviewItem,
  actions: DecisionActions
): { yes: Answer<Promise<unknown>>; no: Answer<Promise<unknown>> } =>
  answersWith(item, actions, (mutation, decision) => mutation.mutateAsync(decision));

/** "To confirm (N)": each suggestion on a team or service, answered where it is shown. */
export const ToConfirmBlock = ({
  items,
  canManage,
  showService = true,
  compact = false,
}: {
  items: ReviewItem[];
  canManage: boolean;
  /** Off in the service flyout, where every item is about that one service. */
  showService?: boolean;
  /** Small lines with small buttons instead of a large panel (inside a flyout's Details). */
  compact?: boolean;
}) => {
  const actions = useOwnershipApiActions();
  if (items.length === 0) {
    return null;
  }
  return (
    <EuiPanel
      hasBorder
      paddingSize={compact ? 's' : 'm'}
      color="warning"
      data-test-subj="nightshiftToConfirm"
    >
      <EuiTitle size={compact ? 'xxxs' : 'xxs'}>
        <h3>
          {i18n.translate('xpack.nightshift.ownershipPages.review.title', {
            defaultMessage: 'To confirm ({count})',
            values: { count: items.length },
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {items.map((item) => {
        const answers = answersFor(item, actions);
        const origin = describeOrigin(item);
        return (
          <EuiFlexGroup
            key={item.key}
            gutterSize="s"
            alignItems="center"
            responsive={false}
            wrap
            data-test-subj={`nightshiftToConfirmItem-${item.key}`}
          >
            <EuiFlexItem css={{ minInlineSize: 0 }}>
              <EuiText size="s">{describeReviewItem(item, showService)}</EuiText>
              {origin ? (
                <EuiText size="xs" color="subdued">
                  {origin}
                </EuiText>
              ) : null}
            </EuiFlexItem>
            {canManage ? (
              <>
                <EuiFlexItem grow={false}>
                  {compact ? (
                    <EuiButtonEmpty
                      size="xs"
                      iconType="check"
                      onClick={answers.yes.run}
                      data-test-subj="nightshiftToConfirmYes"
                    >
                      {answers.yes.label}
                    </EuiButtonEmpty>
                  ) : (
                    <EuiButton
                      size="s"
                      onClick={answers.yes.run}
                      data-test-subj="nightshiftToConfirmYes"
                    >
                      {answers.yes.label}
                    </EuiButton>
                  )}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size={compact ? 'xs' : 's'}
                    color={compact ? 'text' : 'primary'}
                    onClick={answers.no.run}
                    data-test-subj="nightshiftToConfirmNo"
                  >
                    {answers.no.label}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </>
            ) : null}
          </EuiFlexGroup>
        );
      })}
    </EuiPanel>
  );
};
