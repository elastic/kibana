/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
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
    defaultMessage: 'Fallback team',
  }),
  owner: i18n.translate('xpack.nightshift.ownershipPages.field.owner', {
    defaultMessage: 'Owner',
  }),
  kind: i18n.translate('xpack.nightshift.ownershipPages.field.kind', {
    defaultMessage: 'Kind',
  }),
  telemetry_names: i18n.translate('xpack.nightshift.ownershipPages.field.telemetry', {
    defaultMessage: 'Telemetry names',
  }),
  aliases: i18n.translate('xpack.nightshift.ownershipPages.field.aliases', {
    defaultMessage: 'Aliases',
  }),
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
