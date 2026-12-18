/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { SummaryStats } from './use_cluster_summaries';
import type { OnDeviceModel } from './use_on_device_model';
import type { TaggingStats } from './use_semantic_tags';

/**
 * Where the tags come from right now: `model` for the on-device model, `mixed` while it is
 * still working through the steps, `rules` for the fallback and `error` when the model failed.
 */
export type SemanticSourceKind = 'checking' | 'rules' | 'mixed' | 'model' | 'error';

export interface SemanticSource {
  readonly kind: SemanticSourceKind;
  readonly label: string;
  readonly detail: string;
}

interface Params {
  readonly availability: OnDeviceModel['availability'];
  readonly startFailed: boolean;
  readonly progress: number | undefined;
  readonly hasSession: boolean;
  readonly tags: TaggingStats;
  readonly cards: SummaryStats;
}

const RULES_DETAIL = i18n.translate('workflows.semanticZoom.status.rulesDetail', {
  defaultMessage:
    'Steps are tagged by simple rules on their type and name, and cards list their step names.',
});

const getCardsDetail = ({ cards, isModel }: { cards: SummaryStats; isModel: boolean }): string => {
  if (!isModel || cards.total === 0) return '';
  if (cards.failed) {
    return i18n.translate('workflows.semanticZoom.status.cardsFailed', {
      defaultMessage:
        'The model could not write some card descriptions, so those cards list their step names.',
    });
  }
  return i18n.translate('workflows.semanticZoom.status.cards', {
    defaultMessage:
      '{summarized} of {total} cards at this zoom level have a description the model wrote; the others list their step names.',
    values: { summarized: cards.summarized, total: cards.total },
  });
};

export const getSemanticSource = ({
  availability,
  startFailed,
  progress,
  hasSession,
  tags,
  cards,
}: Params): SemanticSource => {
  if (startFailed || tags.failed) {
    return {
      kind: 'error',
      label: i18n.translate('workflows.semanticZoom.status.error', {
        defaultMessage: 'Tags: rules (model error)',
      }),
      detail: i18n.translate('workflows.semanticZoom.status.errorDetail', {
        defaultMessage:
          'The on-device model returned an error, so steps it has not tagged use simple rules on their type and name.',
      }),
    };
  }

  if (availability === 'checking') {
    return {
      kind: 'checking',
      label: i18n.translate('workflows.semanticZoom.status.checking', {
        defaultMessage: 'Checking for an on-device model…',
      }),
      detail: RULES_DETAIL,
    };
  }

  if (availability === 'unavailable') {
    return {
      kind: 'rules',
      label: i18n.translate('workflows.semanticZoom.status.unavailable', {
        defaultMessage: 'Tags: rules (no on-device model)',
      }),
      detail: i18n.translate('workflows.semanticZoom.status.unavailableDetail', {
        defaultMessage:
          'This browser cannot run an on-device model: it needs Chrome 148 or later, or Edge with the Prompt API enabled, and enough disk space and GPU. {rules}',
        values: { rules: RULES_DETAIL },
      }),
    };
  }

  if (availability === 'downloadable' || availability === 'downloading') {
    return {
      kind: 'rules',
      label:
        availability === 'downloading'
          ? i18n.translate('workflows.semanticZoom.status.downloading', {
              defaultMessage: 'Tags: rules (downloading model {percent}%)',
              values: { percent: Math.round((progress ?? 0) * 100) },
            })
          : i18n.translate('workflows.semanticZoom.status.downloadable', {
              defaultMessage: 'Tags: rules (model not downloaded)',
            }),
      detail: i18n.translate('workflows.semanticZoom.status.downloadableDetail', {
        defaultMessage:
          'The on-device model is not on this machine yet. Use the button to download it. {rules}',
        values: { rules: RULES_DETAIL },
      }),
    };
  }

  if (!hasSession) {
    return {
      kind: 'rules',
      label: i18n.translate('workflows.semanticZoom.status.starting', {
        defaultMessage: 'Tags: rules (starting model…)',
      }),
      detail: RULES_DETAIL,
    };
  }

  const isComplete = tags.total === 0 || tags.modelTagged >= tags.total;
  return {
    kind: isComplete ? 'model' : 'mixed',
    label: isComplete
      ? i18n.translate('workflows.semanticZoom.status.model', {
          defaultMessage: 'Tags: on-device model',
        })
      : i18n.translate('workflows.semanticZoom.status.modelProgress', {
          defaultMessage: 'Tags: on-device model {done}/{total}',
          values: { done: tags.modelTagged, total: tags.total },
        }),
    detail: [
      i18n.translate('workflows.semanticZoom.status.modelDetail', {
        defaultMessage:
          '{done} of {total} steps are tagged by the on-device model{working}; the rest use simple rules on their type and name.',
        values: {
          done: tags.modelTagged,
          total: tags.total,
          working: tags.isTagging ? ' (still working)' : '',
        },
      }),
      getCardsDetail({ cards, isModel: true }),
    ]
      .filter(Boolean)
      .join(' '),
  };
};
