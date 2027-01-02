/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ProposalConfidence } from '@kbn/proposals-common';
import type { HypothesisStatus } from '../../../common/hypotheses/hypotheses';
import { HYPOTHESIS_STATUS_LABELS } from '../attachments/translations';

export const HYPOTHESIS_TREE_TITLE = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.title',
  {
    defaultMessage: 'Hypothesis tree',
  }
);

export const OPEN_HYPOTHESIS_TREE_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.card.title',
  {
    defaultMessage: 'View hypothesis tree',
  }
);

export const hypothesesAnalyzedLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.card.description', {
    defaultMessage: '{count, plural, one {# hypothesis analyzed} other {# hypotheses analyzed}}',
    values: { count },
  });

export const openHypothesisTreeAriaLabel = (description: string): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.card.ariaLabel', {
    defaultMessage: 'Open the hypothesis tree: {description}',
    values: { description },
  });

export const NODE_LABELS = {
  trigger: i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.trigger', {
    defaultMessage: 'Trigger',
  }),
  hypothesis: i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.hypothesis', {
    defaultMessage: 'Hypothesis',
  }),
  conclusion: i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.conclusion', {
    defaultMessage: 'Conclusion',
  }),
  proposedAction: i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.proposedAction', {
    defaultMessage: 'Proposed action',
  }),
};

export const hypothesesCountLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.hypothesesCount', {
    defaultMessage: '{count, plural, one {# hypothesis} other {# hypotheses}}',
    values: { count },
  });

export const actionsCountLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.actionsCount', {
    defaultMessage: '{count, plural, one {# proposed action} other {# proposed actions}}',
    values: { count },
  });

export const moreSubjectsLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.moreSubjects', {
    defaultMessage: '+{count} more',
    values: { count },
  });

export const HYPOTHESES_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.node.hypotheses',
  { defaultMessage: 'Hypotheses' }
);

export const triggerAlertsLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.triggerAlerts', {
    defaultMessage: 'Trigger · {count} alerts',
    values: { count },
  });

export const moreHypothesesLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.moreHypotheses', {
    defaultMessage: '+{count} more',
    values: { count },
  });

export const showMoreHypothesesLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.showMoreHypotheses', {
    defaultMessage: 'Show {count} more {count, plural, one {hypothesis} other {hypotheses}}',
    values: { count },
  });

export const showMoreActionsLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.showMoreActions', {
    defaultMessage: 'Show {count} more',
    values: { count },
  });

export const SHOW_LESS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.node.showLess',
  { defaultMessage: 'Show less' }
);

export const RECOMMENDED_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.node.recommended',
  { defaultMessage: 'Recommended' }
);

/** A card's header: what it is, then the confidence, such as "Conclusion · Confidence 87%". */
export const withConfidenceLabel = (label: string, confidence: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.withConfidence', {
    defaultMessage: '{label} · Confidence {confidence}%',
    values: { label, confidence: Math.round(confidence * 100) },
  });

export const UNRESOLVED_HYPOTHESIS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.status.unresolved',
  { defaultMessage: 'Unresolved' }
);

/** A hypothesis card's header: its status, then what its confidence means, such as "Confirmed · 90% likely the cause". */
export const statusWithLikelyCauseLabel = (status: string, confidence: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.statusWithLikelyCause', {
    defaultMessage: '{status} · {confidence}% likely the cause',
    values: { status, confidence: Math.round(confidence * 100) },
  });

export const hypothesisPositionLabel = (position: number, total: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.detail.position', {
    defaultMessage: 'Hypothesis {position} of {total}',
    values: { position, total },
  });

export const PREVIOUS_HYPOTHESIS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.detail.previous',
  { defaultMessage: 'Previous hypothesis' }
);

export const NEXT_HYPOTHESIS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.detail.next',
  { defaultMessage: 'Next hypothesis' }
);

/** A hypothesis left `investigating` once no agent is running was never settled, not in progress. */
export const getHypothesisStatusLabel = (status: HypothesisStatus, isRunning: boolean): string =>
  status === 'investigating' && !isRunning
    ? UNRESOLVED_HYPOTHESIS_LABEL
    : HYPOTHESIS_STATUS_LABELS[status];

/** One part of the Hypotheses chip's summary, such as "4 dismissed". */
export const hypothesisStatusSummaryLabel = (
  status: HypothesisStatus,
  count: number,
  isRunning: boolean
): string => {
  if (status === 'investigating' && !isRunning) {
    return i18n.translate('xpack.agenticInvestigations.hypothesisTree.statusSummary.unresolved', {
      defaultMessage: '{count} unresolved',
      values: { count },
    });
  }
  switch (status) {
    case 'confirmed':
      return i18n.translate('xpack.agenticInvestigations.hypothesisTree.statusSummary.confirmed', {
        defaultMessage: '{count} confirmed',
        values: { count },
      });
    case 'dismissed':
      return i18n.translate('xpack.agenticInvestigations.hypothesisTree.statusSummary.dismissed', {
        defaultMessage: '{count} dismissed',
        values: { count },
      });
    case 'investigating':
      return i18n.translate(
        'xpack.agenticInvestigations.hypothesisTree.statusSummary.investigating',
        { defaultMessage: '{count} in progress', values: { count } }
      );
    default: {
      const exhaustive: never = status;
      throw new Error(`Unhandled hypothesis status: ${exhaustive}`);
    }
  }
};

export const PROPOSAL_CONFIDENCE_LABELS: Record<ProposalConfidence, string> = {
  high: i18n.translate('xpack.agenticInvestigations.hypothesisTree.proposalConfidence.high', {
    defaultMessage: 'High confidence',
  }),
  medium: i18n.translate('xpack.agenticInvestigations.hypothesisTree.proposalConfidence.medium', {
    defaultMessage: 'Medium confidence',
  }),
  low: i18n.translate('xpack.agenticInvestigations.hypothesisTree.proposalConfidence.low', {
    defaultMessage: 'Low confidence',
  }),
};

export const CLOSE_DETAILS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.detail.close',
  {
    defaultMessage: 'Close details',
  }
);

export const FIT_VIEW_LABEL = i18n.translate('xpack.agenticInvestigations.hypothesisTree.fitView', {
  defaultMessage: 'Fit to view',
});
export const INVESTIGATING_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.investigating',
  {
    defaultMessage: 'Investigating…',
  }
);

export const VIEW_ALERT_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.node.viewAlert',
  { defaultMessage: 'View alert' }
);
export const viewAlertsLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypothesisTree.node.viewAlerts', {
    defaultMessage: 'View {count} alerts',
    values: { count },
  });

export const OPEN_SLACK_THREAD_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypothesisTree.node.openSlackThread',
  { defaultMessage: 'Open in Slack' }
);
