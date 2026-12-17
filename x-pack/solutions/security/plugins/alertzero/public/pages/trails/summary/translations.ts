/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** All copy of the trail Summary. The builder holds none: it returns kinds, these words them. */

/* -------------------------------------------------------------------------- */
/* Run                                                                        */
/* -------------------------------------------------------------------------- */

export const SUMMARY_PANEL_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.trails.summary.panel.ariaLabel',
  { defaultMessage: 'Trail summary' }
);

export const SUMMARY_RUN_IN_PROGRESS_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.run.inProgressTitle',
  { defaultMessage: 'This run is still in progress' }
);

export const SUMMARY_RUN_IN_PROGRESS_BODY = i18n.translate(
  'xpack.alertzero.trails.summary.run.inProgressBody',
  { defaultMessage: 'The groups below can change until the run completes.' }
);

export const SUMMARY_RUN_IN_PROGRESS_NO_GROUPS_BODY = i18n.translate(
  'xpack.alertzero.trails.summary.run.inProgressNoGroupsBody',
  { defaultMessage: 'Results appear when the run completes.' }
);

export const SUMMARY_RUN_FAILED_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.run.failedTitle',
  { defaultMessage: 'This run failed' }
);

export const SUMMARY_RUN_FAILED_BODY = i18n.translate(
  'xpack.alertzero.trails.summary.run.failedBody',
  { defaultMessage: 'The groups below show what was recorded before the run stopped.' }
);

export const SUMMARY_RUN_FAILED_NO_GROUPS_BODY = i18n.translate(
  'xpack.alertzero.trails.summary.run.failedNoGroupsBody',
  { defaultMessage: 'No results were recorded before the run stopped.' }
);

export const SUMMARY_RUN_UNAVAILABLE_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.run.unavailableTitle',
  { defaultMessage: 'This run could not be read' }
);

export const SUMMARY_RUN_SKIPPED = i18n.translate('xpack.alertzero.trails.summary.run.skipped', {
  defaultMessage: 'This run was skipped.',
});

export const SUMMARY_RUN_NO_GROUPS = i18n.translate('xpack.alertzero.trails.summary.run.noGroups', {
  defaultMessage: 'No alert groups were recorded for this run.',
});

export const SUMMARY_RUN_OPEN_RULE = i18n.translate('xpack.alertzero.trails.summary.run.openRule', {
  defaultMessage: 'Open rule',
});

export const SUMMARY_RUN_OPEN_RUN = i18n.translate('xpack.alertzero.trails.summary.run.openRun', {
  defaultMessage: 'Open triage run',
});

/* -------------------------------------------------------------------------- */
/* Group                                                                      */
/* -------------------------------------------------------------------------- */

export const SUMMARY_GROUP_FOCUS_BADGE = i18n.translate(
  'xpack.alertzero.trails.summary.group.focusBadge',
  { defaultMessage: 'Focus alert' }
);

export const SUMMARY_GROUP_FOCUS_BADGE_TOOLTIP = i18n.translate(
  'xpack.alertzero.trails.summary.group.focusBadgeTooltip',
  { defaultMessage: 'This group contains the alert you opened the trail from.' }
);

/** The verdict with its confidence against the floor the group was compared to. */
export const getSummaryHeadlineAgainstFloor = (
  verdict: string,
  confidence: string,
  floor: string,
  comparison: 'above' | 'equal' | 'below'
): string =>
  i18n.translate('xpack.alertzero.trails.summary.group.headlineAgainstFloor', {
    defaultMessage:
      '{verdict} at {confidence}, {comparison, select, below {below the {floor} floor} equal {at the {floor} floor} other {above the {floor} floor}}',
    values: { verdict, confidence, floor, comparison },
  });

/** Joins the ends of a confidence range; an en dash, as in a numeric range. */
export const getSummaryConfidenceRange = (min: string, max: string): string =>
  i18n.translate('xpack.alertzero.trails.summary.group.confidenceRange', {
    defaultMessage: '{min}–{max}',
    values: { min, max },
  });

export const SUMMARY_GROUP_WHY_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.group.whyTitle',
  { defaultMessage: 'Why' }
);

/** Names the alert a rationale belongs to, for a group of several alerts. */
export const getSummaryGroupRationaleLabel = (alertId: string): string =>
  i18n.translate('xpack.alertzero.trails.summary.group.rationaleLabel', {
    defaultMessage: 'Rationale for alert {alertId}',
    values: { alertId },
  });

export const SUMMARY_GROUP_UNAVAILABLE_NOTICE = i18n.translate(
  'xpack.alertzero.trails.summary.group.unavailableNotice',
  { defaultMessage: 'Some parts of this trail could not be read. See Details.' }
);

export const SUMMARY_GROUP_CONFIDENCES_DIFFER = i18n.translate(
  'xpack.alertzero.trails.summary.group.confidencesDiffer',
  { defaultMessage: 'The alerts in this group have different confidences.' }
);

export const SUMMARY_GROUP_RATIONALE_SHOW_MORE = i18n.translate(
  'xpack.alertzero.trails.summary.group.rationaleShowMore',
  { defaultMessage: 'Show full rationale' }
);

export const SUMMARY_GROUP_RATIONALE_SHOW_LESS = i18n.translate(
  'xpack.alertzero.trails.summary.group.rationaleShowLess',
  { defaultMessage: 'Show less' }
);

export const SUMMARY_GROUP_VIEW_ALERTS = i18n.translate(
  'xpack.alertzero.trails.summary.group.viewAlerts',
  { defaultMessage: 'View in Alerts' }
);

export const SUMMARY_GROUP_OPEN_INVESTIGATION = i18n.translate(
  'xpack.alertzero.trails.summary.group.openInvestigation',
  { defaultMessage: 'Open Investigation' }
);

/* -------------------------------------------------------------------------- */
/* What it means                                                              */
/* -------------------------------------------------------------------------- */

export const getSummaryMeaningAwaitingDecision = (expiresAt?: string): string =>
  expiresAt
    ? i18n.translate('xpack.alertzero.trails.summary.meaning.awaitingDecisionExpires', {
        defaultMessage: 'Awaiting a decision. The proposal expires {expiresAt}.',
        values: { expiresAt },
      })
    : i18n.translate('xpack.alertzero.trails.summary.meaning.awaitingDecision', {
        defaultMessage: 'Awaiting a decision.',
      });

export const getSummaryMeaningAwaitingExpired = (expiresAt?: string): string =>
  expiresAt
    ? i18n.translate('xpack.alertzero.trails.summary.meaning.awaitingExpiredAt', {
        defaultMessage:
          'The proposal is past its expiry time ({expiresAt}) and no decision is recorded.',
        values: { expiresAt },
      })
    : i18n.translate('xpack.alertzero.trails.summary.meaning.awaitingExpired', {
        defaultMessage: 'The proposal is past its expiry time and no decision is recorded.',
      });

/** Numbers only when both are known: half a comparison would mislead. */
export const getSummaryMeaningBelowFloor = (confidence?: string, floor?: string): string =>
  confidence !== undefined && floor !== undefined
    ? i18n.translate('xpack.alertzero.trails.summary.meaning.belowFloorValues', {
        defaultMessage:
          'No proposal: the lowest confidence, {confidence}, is below the confidence floor of {floor}.',
        values: { confidence, floor },
      })
    : i18n.translate('xpack.alertzero.trails.summary.meaning.belowFloor', {
        defaultMessage: 'No proposal: the confidence is below the confidence floor.',
      });

export const SUMMARY_MEANING_TEXT = {
  proposal_pending_creation: i18n.translate(
    'xpack.alertzero.trails.summary.meaning.pendingCreation',
    { defaultMessage: 'A proposal is tagged on these alerts, but no proposal record exists yet.' }
  ),
  executing: i18n.translate('xpack.alertzero.trails.summary.meaning.executing', {
    defaultMessage: 'The proposed action is running.',
  }),
  superseded: i18n.translate('xpack.alertzero.trails.summary.meaning.superseded', {
    defaultMessage: 'The proposal was replaced by a newer revision.',
  }),
  not_a_false_positive: i18n.translate('xpack.alertzero.trails.summary.meaning.notFalsePositive', {
    defaultMessage: 'Not a false positive, so no proposal was created.',
  }),
  in_progress: i18n.translate('xpack.alertzero.trails.summary.meaning.inProgress', {
    defaultMessage: 'The run has not reached a result for these alerts yet.',
  }),
  closed_as_false_positive: i18n.translate('xpack.alertzero.trails.summary.meaning.closed', {
    defaultMessage: 'The alerts were closed as false positives.',
  }),
  dismissed: i18n.translate('xpack.alertzero.trails.summary.meaning.dismissed', {
    defaultMessage: 'The proposal was dismissed.',
  }),
  rejected: i18n.translate('xpack.alertzero.trails.summary.meaning.rejected', {
    defaultMessage: 'The proposal was rejected.',
  }),
  expired: i18n.translate('xpack.alertzero.trails.summary.meaning.expired', {
    defaultMessage: 'The proposal expired without a decision.',
  }),
  action_failed: i18n.translate('xpack.alertzero.trails.summary.meaning.actionFailed', {
    defaultMessage: 'The proposed action failed.',
  }),
  no_action: i18n.translate('xpack.alertzero.trails.summary.meaning.noAction', {
    defaultMessage: 'No action was taken.',
  }),
  triage_failed: i18n.translate('xpack.alertzero.trails.summary.meaning.triageFailed', {
    defaultMessage: 'Triage failed for these alerts.',
  }),
} as const;

/** The outcome of a closed group whose proposed action this UI cannot name. */
export const SUMMARY_MEANING_ACTION_COMPLETED = i18n.translate(
  'xpack.alertzero.trails.summary.meaning.actionCompleted',
  { defaultMessage: 'The proposed action completed.' }
);

export const SUMMARY_MEANING_UNAVAILABLE = i18n.translate(
  'xpack.alertzero.trails.summary.meaning.unavailable',
  { defaultMessage: 'The result cannot be told from the recorded trail.' }
);

export const getSummaryMeaningUnavailable = (reason: string): string =>
  i18n.translate('xpack.alertzero.trails.summary.meaning.unavailableReason', {
    defaultMessage: 'The result cannot be shown. {reason}.',
    values: { reason },
  });

/* -------------------------------------------------------------------------- */
/* The proposal                                                               */
/* -------------------------------------------------------------------------- */

export const getSummaryProposalCategory = (category: string): string =>
  i18n.translate('xpack.alertzero.trails.summary.proposal.category', {
    defaultMessage: 'Proposal category: {category}',
    values: { category },
  });

export const getSummaryProposalCovers = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.summary.proposal.covers', {
    defaultMessage: 'The proposal covers {count, plural, one {# alert} other {# alerts}}.',
    values: { count },
  });

export const SUMMARY_PROPOSAL_ACTION = {
  close_alerts_as_false_positive: i18n.translate(
    'xpack.alertzero.trails.summary.proposal.actionClose',
    { defaultMessage: 'Proposed action: close the alerts as false positives.' }
  ),
  unknown: i18n.translate('xpack.alertzero.trails.summary.proposal.actionUnknown', {
    defaultMessage: 'Proposed action: an action.',
  }),
} as const;

/* -------------------------------------------------------------------------- */
/* Details                                                                    */
/* -------------------------------------------------------------------------- */

export const SUMMARY_DETAILS_BUTTON = i18n.translate(
  'xpack.alertzero.trails.summary.details.button',
  { defaultMessage: 'Details' }
);

export const SUMMARY_DETAILS_LABELS = {
  floor: i18n.translate('xpack.alertzero.trails.summary.details.floor', {
    defaultMessage: 'Run confidence floor',
  }),
  autonomy: i18n.translate('xpack.alertzero.trails.summary.details.autonomy', {
    defaultMessage: 'Autonomy',
  }),
  started: i18n.translate('xpack.alertzero.trails.summary.details.started', {
    defaultMessage: 'Run started',
  }),
  duration: i18n.translate('xpack.alertzero.trails.summary.details.duration', {
    defaultMessage: 'Run duration',
  }),
  earlierAttempts: i18n.translate('xpack.alertzero.trails.summary.details.earlierAttempts', {
    defaultMessage: 'Earlier attempts',
  }),
} as const;

export const SUMMARY_DETAILS_UNAVAILABLE_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.details.unavailableTitle',
  { defaultMessage: 'Parts of the trail that could not be read' }
);

export const SUMMARY_DETAILS_NOT_RECORDED_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.details.notRecordedTitle',
  { defaultMessage: 'Not recorded for this group' }
);

export const SUMMARY_DETAILS_ALERTS_TITLE = i18n.translate(
  'xpack.alertzero.trails.summary.details.alertsTitle',
  { defaultMessage: 'Alerts in this group' }
);
