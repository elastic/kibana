/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { TrailLinkKind } from '@kbn/alertzero-common';

export const PAGE_TITLE = i18n.translate('xpack.alertzero.trails.pageTitle', {
  defaultMessage: 'Trails',
});

export const PAGE_SUBTITLE = i18n.translate('xpack.alertzero.trails.pageSubtitle', {
  defaultMessage: 'Follow each alert triage run from the alerts it picked up to the outcome.',
});

export const MISSING_PROPOSALS_PRIVILEGES_TITLE = i18n.translate(
  'xpack.alertzero.trails.missingProposalsPrivilegesTitle',
  { defaultMessage: 'Contact your administrator for access' }
);

export const MISSING_PROPOSALS_PRIVILEGES_DESCRIPTION = i18n.translate(
  'xpack.alertzero.trails.missingProposalsPrivilegesDescription',
  {
    defaultMessage: 'To view trails in this space, you need the Proposed Actions Read privilege.',
  }
);

/* -------------------------------------------------------------------------- */
/* Range panel                                                                */
/* -------------------------------------------------------------------------- */

export const RANGE_LEGEND = i18n.translate('xpack.alertzero.trails.range.legend', {
  defaultMessage: 'Time range',
});

export const RANGE_OPTION_LABELS = {
  '24h': i18n.translate('xpack.alertzero.trails.range.last24Hours', {
    defaultMessage: 'Last 24 hours',
  }),
  '7d': i18n.translate('xpack.alertzero.trails.range.last7Days', {
    defaultMessage: 'Last 7 days',
  }),
  '30d': i18n.translate('xpack.alertzero.trails.range.last30Days', {
    defaultMessage: 'Last 30 days',
  }),
} as const;

export const SUMMARY_ERROR_TITLE = i18n.translate('xpack.alertzero.trails.summary.errorTitle', {
  defaultMessage: "The outcome summary couldn't be loaded",
});

export const SUMMARY_ERROR_BODY = i18n.translate('xpack.alertzero.trails.summary.errorBody', {
  defaultMessage: 'The list of trails below is not affected. Try again in a moment.',
});

export const SUMMARY_UNIT_ALERTS = i18n.translate('xpack.alertzero.trails.summary.unitAlerts', {
  defaultMessage: 'alerts',
});

export const SUMMARY_UNIT_PROPOSALS = i18n.translate(
  'xpack.alertzero.trails.summary.unitProposals',
  { defaultMessage: 'proposals' }
);

export const SUMMARY_TILE_LABELS = {
  truePositive: i18n.translate('xpack.alertzero.trails.summary.truePositive', {
    defaultMessage: 'True positive',
  }),
  falsePositive: i18n.translate('xpack.alertzero.trails.summary.falsePositive', {
    defaultMessage: 'False positive (proposed)',
  }),
  inconclusive: i18n.translate('xpack.alertzero.trails.summary.inconclusive', {
    defaultMessage: 'Inconclusive',
  }),
  failed: i18n.translate('xpack.alertzero.trails.summary.failed', {
    defaultMessage: 'Failed',
  }),
  pendingProposals: i18n.translate('xpack.alertzero.trails.summary.pendingProposals', {
    defaultMessage: 'Pending proposals',
  }),
} as const;

/* -------------------------------------------------------------------------- */
/* Trail list                                                                 */
/* -------------------------------------------------------------------------- */

export const LIST_COLUMN_RUN = i18n.translate('xpack.alertzero.trails.list.column.run', {
  defaultMessage: 'Triage run',
});

export const LIST_CAPTION = i18n.translate('xpack.alertzero.trails.listCaption', {
  defaultMessage:
    'Each row is one triage run: a sweep triages the pending alerts of a rule in one batch. A run appears in every panel that holds some of its alerts.',
});

export const LIST_COLUMN_ALERTS = i18n.translate('xpack.alertzero.trails.list.column.alerts', {
  defaultMessage: 'Alerts',
});

export const LIST_COLUMN_VERDICTS = i18n.translate('xpack.alertzero.trails.list.column.verdicts', {
  defaultMessage: 'Verdicts',
});

export const LIST_COLUMN_STATUS = i18n.translate('xpack.alertzero.trails.list.column.status', {
  defaultMessage: 'Status',
});

/** Shown where a run has no rule name, alert count or verdicts to report. */
/** What a missing value shows in the list and on the cards. */
export const EM_DASH = '—';

export const LIST_NOT_AVAILABLE = EM_DASH;

export const LIST_LOADING = i18n.translate('xpack.alertzero.trails.list.loading', {
  defaultMessage: 'Loading trails…',
});

export const LIST_ERROR_TITLE = i18n.translate('xpack.alertzero.trails.list.errorTitle', {
  defaultMessage: "The trails couldn't be loaded",
});

export const LIST_ERROR_BODY = i18n.translate('xpack.alertzero.trails.list.errorBody', {
  defaultMessage: 'Try again in a moment.',
});

export const LIST_COLUMN_RULE = i18n.translate('xpack.alertzero.trails.list.column.rule', {
  defaultMessage: 'Detection rule',
});

export const RUNS_COLUMN_ACTIONS = i18n.translate('xpack.alertzero.trails.runs.column.actions', {
  defaultMessage: 'Actions',
});

export const RUNS_PANEL_TITLES = {
  true_positive: i18n.translate('xpack.alertzero.trails.runs.title.truePositive', {
    defaultMessage: 'True positive',
  }),
  false_positive: i18n.translate('xpack.alertzero.trails.runs.title.falsePositive', {
    defaultMessage: 'False positive',
  }),
  other: i18n.translate('xpack.alertzero.trails.runs.title.other', {
    defaultMessage: 'Other',
  }),
} as const;

export const RUNS_GRID_ARIA_LABELS = {
  true_positive: i18n.translate('xpack.alertzero.trails.runs.gridAriaLabel.truePositive', {
    defaultMessage: 'Triage runs with true positive alerts',
  }),
  false_positive: i18n.translate('xpack.alertzero.trails.runs.gridAriaLabel.falsePositive', {
    defaultMessage: 'Triage runs with false positive alerts',
  }),
  other: i18n.translate('xpack.alertzero.trails.runs.gridAriaLabel.other', {
    defaultMessage: 'Other triage runs',
  }),
} as const;

export const RUNS_EMPTY = {
  true_positive: i18n.translate('xpack.alertzero.trails.runs.empty.truePositive', {
    defaultMessage: 'No triage runs with true positive alerts in this range.',
  }),
  false_positive: i18n.translate('xpack.alertzero.trails.runs.empty.falsePositive', {
    defaultMessage: 'No triage runs with false positive alerts in this range.',
  }),
  other: i18n.translate('xpack.alertzero.trails.runs.empty.other', {
    defaultMessage:
      'No other triage runs in this range: runs with inconclusive or no-verdict alerts, and runs that failed or are still in progress.',
  }),
} as const;

export const getRunsCountLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.runs.count', {
    defaultMessage: '{count, plural, one {# run} other {# runs}}',
    values: { count },
  });

export const RUNS_COUNT_LOADING = i18n.translate('xpack.alertzero.trails.runs.countLoading', {
  defaultMessage: 'Loading the number of runs',
});

export const RUNS_RETRY = i18n.translate('xpack.alertzero.trails.runs.retry', {
  defaultMessage: 'Try again',
});

export const getRunsTruncatedNote = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.runs.truncatedNote', {
    defaultMessage:
      'This range has more runs than can be grouped by verdict: the panels list the newest {count, plural, one {# run} other {# runs}} of the range.',
    values: { count },
  });

export const RUNS_ACTION_OPEN_TRAIL = i18n.translate('xpack.alertzero.trails.runs.openTrail', {
  defaultMessage: 'Open trail',
});

export const RUNS_ACTION_OPEN_RULE = i18n.translate('xpack.alertzero.trails.runs.openRule', {
  defaultMessage: 'Open detection rule',
});

export const RUNS_ACTION_OPEN_RUN = i18n.translate('xpack.alertzero.trails.runs.openRun', {
  defaultMessage: 'Open workflow execution',
});

export const getOpenTrailLabel = (startedAt: string, ruleName?: string): string =>
  ruleName
    ? i18n.translate('xpack.alertzero.trails.list.openTrailWithRule', {
        defaultMessage: 'Open trail of the triage run started {startedAt} for {ruleName}',
        values: { startedAt, ruleName },
      })
    : i18n.translate('xpack.alertzero.trails.list.openTrail', {
        defaultMessage: 'Open trail of the triage run started {startedAt}',
        values: { startedAt },
      });

export const VIEW_TRAIL_LINK = i18n.translate('xpack.alertzero.trails.viewTrailLink', {
  defaultMessage: 'View trail',
});

export const getViewTrailLinkAriaLabel = (title: string): string =>
  i18n.translate('xpack.alertzero.trails.viewTrailLinkAria', {
    defaultMessage: 'View trail for {title}',
    values: { title },
  });

export const VERDICT_COUNT_LABELS = {
  true_positive: (count: number): string =>
    i18n.translate('xpack.alertzero.trails.list.verdict.truePositive', {
      defaultMessage: '{count} true positive',
      values: { count },
    }),
  false_positive: (count: number): string =>
    i18n.translate('xpack.alertzero.trails.list.verdict.falsePositive', {
      defaultMessage: '{count} false positive',
      values: { count },
    }),
  inconclusive: (count: number): string =>
    i18n.translate('xpack.alertzero.trails.list.verdict.inconclusive', {
      defaultMessage: '{count} inconclusive',
      values: { count },
    }),
  no_verdict: (count: number): string =>
    i18n.translate('xpack.alertzero.trails.list.verdict.noVerdict', {
      defaultMessage: '{count} no verdict',
      values: { count },
    }),
} as const;

export const STATUS_LABELS = {
  completed: i18n.translate('xpack.alertzero.trails.list.status.completed', {
    defaultMessage: 'Completed',
  }),
  inProgress: i18n.translate('xpack.alertzero.trails.list.status.inProgress', {
    defaultMessage: 'In progress',
  }),
  failed: i18n.translate('xpack.alertzero.trails.list.status.failed', {
    defaultMessage: 'Failed',
  }),
} as const;

/* -------------------------------------------------------------------------- */
/* Trail graph                                                                */
/* -------------------------------------------------------------------------- */

/** Reads a label from a map, or returns the raw key for a value the map does not know. */
export const labelOrRaw = (labels: Readonly<Record<string, string>>, key: string): string =>
  Object.prototype.hasOwnProperty.call(labels, key) ? labels[key] : key;

/** Connector pill text for the link kinds that need nothing from their neighbours. */
export const GRAPH_CONNECTOR_LABELS = {
  triaged_in: i18n.translate('xpack.alertzero.trails.graph.connector.triagedIn', {
    defaultMessage: 'Triaged by run',
  }),
  reviewed_by: i18n.translate('xpack.alertzero.trails.graph.connector.reviewedBy', {
    defaultMessage: 'Reviewed by run',
  }),
  created: i18n.translate('xpack.alertzero.trails.graph.connector.created', {
    defaultMessage: 'Created',
  }),
  recorded_in: i18n.translate('xpack.alertzero.trails.graph.connector.recordedIn', {
    defaultMessage: 'Recorded in Investigation',
  }),
  opened: i18n.translate('xpack.alertzero.trails.graph.connector.opened', {
    defaultMessage: 'Proposed',
  }),
  resulted_in: i18n.translate('xpack.alertzero.trails.graph.connector.resultedIn', {
    defaultMessage: 'Resulted in',
  }),
  evaluated: i18n.translate('xpack.alertzero.trails.graph.connector.evaluated', {
    defaultMessage: 'Evaluated',
  }),
  raised: i18n.translate('xpack.alertzero.trails.graph.connector.raised', {
    defaultMessage: 'Raised',
  }),
} as const satisfies Readonly<Record<Exclude<TrailLinkKind, 'classified_as'>, string>>;

export const getGraphConnectorEvaluatedLabel = (floor: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.connector.evaluatedFloor', {
    defaultMessage: 'Evaluated vs floor {floor}',
    values: { floor },
  });

export const getGraphConnectorClassifiedLabel = (verdict: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.connector.classified', {
    defaultMessage: 'Classified: {verdict}',
    values: { verdict },
  });

export const getGraphConnectorClassifiedConfidenceLabel = (
  verdict: string,
  confidence: string
): string =>
  i18n.translate('xpack.alertzero.trails.graph.connector.classifiedConfidence', {
    defaultMessage: 'Classified: {verdict} ({confidence})',
    values: { verdict, confidence },
  });

/** Joins the ends of a confidence range; an en dash, as in a numeric range. */
export const getGraphConnectorConfidenceRange = (min: string, max: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.connector.confidenceRange', {
    defaultMessage: '{min}–{max}',
    values: { min, max },
  });

export const GRAPH_NODE_STATUS_LABELS = {
  completed: i18n.translate('xpack.alertzero.trails.graph.status.completed', {
    defaultMessage: 'Completed',
  }),
  in_progress: i18n.translate('xpack.alertzero.trails.graph.status.inProgress', {
    defaultMessage: 'In progress',
  }),
  failed: i18n.translate('xpack.alertzero.trails.graph.status.failed', {
    defaultMessage: 'Failed',
  }),
  skipped: i18n.translate('xpack.alertzero.trails.graph.status.skipped', {
    defaultMessage: 'Skipped',
  }),
  pending_creation: i18n.translate('xpack.alertzero.trails.graph.status.pendingCreation', {
    defaultMessage: 'Not created yet',
  }),
  unavailable: i18n.translate('xpack.alertzero.trails.graph.status.unavailable', {
    defaultMessage: 'Unavailable',
  }),
} as const;

/**
 * Sentences for the reason codes of an unavailable node (`TRAIL_NODE_UNAVAILABLE_REASONS`). The two
 * `unrecognized_*` codes have their own message with the raw status, see
 * {@link getGraphUnavailableReason}.
 */
export const GRAPH_UNAVAILABLE_REASON_LABELS = {
  review_not_loaded: i18n.translate('xpack.alertzero.trails.graph.reason.reviewNotLoaded', {
    defaultMessage: 'The review run was not loaded',
  }),
  review_not_found: i18n.translate('xpack.alertzero.trails.graph.reason.reviewNotFound', {
    defaultMessage: 'The review run was not found or you cannot access it',
  }),
  review_unreadable: i18n.translate('xpack.alertzero.trails.graph.reason.reviewUnreadable', {
    defaultMessage: 'The review run could not be read',
  }),
  creation_not_found: i18n.translate('xpack.alertzero.trails.graph.reason.creationNotFound', {
    defaultMessage: 'The run that created the proposal was not found or you cannot access it',
  }),
  creation_unreadable: i18n.translate('xpack.alertzero.trails.graph.reason.creationUnreadable', {
    defaultMessage: 'The run that created the proposal could not be read',
  }),
  no_investigation_recorded: i18n.translate(
    'xpack.alertzero.trails.graph.reason.noInvestigationRecorded',
    { defaultMessage: 'No Investigation is recorded on the alerts' }
  ),
  investigation_not_loaded: i18n.translate(
    'xpack.alertzero.trails.graph.reason.investigationNotLoaded',
    { defaultMessage: 'The Investigation was not loaded' }
  ),
  investigation_not_found: i18n.translate(
    'xpack.alertzero.trails.graph.reason.investigationNotFound',
    { defaultMessage: 'The Investigation was not found or you cannot access it' }
  ),
  investigation_unreadable: i18n.translate(
    'xpack.alertzero.trails.graph.reason.investigationUnreadable',
    { defaultMessage: 'The Investigation could not be read' }
  ),
  no_proposal_recorded: i18n.translate('xpack.alertzero.trails.graph.reason.noProposalRecorded', {
    defaultMessage: 'No proposal is recorded on the alerts',
  }),
  proposals_truncated: i18n.translate('xpack.alertzero.trails.graph.reason.proposalsTruncated', {
    defaultMessage: 'Too many proposals to look up at once',
  }),
  proposals_unreadable: i18n.translate('xpack.alertzero.trails.graph.reason.proposalsUnreadable', {
    defaultMessage: 'The proposals could not be read',
  }),
  evidence_not_recorded: i18n.translate('xpack.alertzero.trails.graph.reason.evidenceNotRecorded', {
    defaultMessage: 'No evidence is recorded for this run',
  }),
  evidence_not_found: i18n.translate('xpack.alertzero.trails.graph.reason.evidenceNotFound', {
    defaultMessage: 'The evidence was not found or you cannot access it',
  }),
  evidence_unreadable: i18n.translate('xpack.alertzero.trails.graph.reason.evidenceUnreadable', {
    defaultMessage: 'The evidence could not be read',
  }),
  investigation_details_unreadable: i18n.translate(
    'xpack.alertzero.trails.graph.reason.investigationDetailsUnreadable',
    { defaultMessage: "The investigation's details could not be read." }
  ),
  investigation_details_not_loaded: i18n.translate(
    'xpack.alertzero.trails.graph.reason.investigationDetailsNotLoaded',
    {
      defaultMessage:
        'The details of this investigation were not loaded: only the first investigations of a trail are read.',
    }
  ),
} as const;

/** The reason of an unavailable node as a sentence; a code this UI does not know is shown raw. */
export const getGraphUnavailableReason = (reason: string, detail?: string): string => {
  const { unrecognizedExecutionStatus, unrecognizedProposalStatus } =
    TRAIL_NODE_UNAVAILABLE_REASONS;
  if (reason === unrecognizedExecutionStatus || reason === unrecognizedProposalStatus) {
    const isExecution = reason === unrecognizedExecutionStatus;
    if (!detail) {
      return isExecution
        ? i18n.translate('xpack.alertzero.trails.graph.reason.unrecognizedExecutionStatusNoValue', {
            defaultMessage: 'Unrecognized execution status',
          })
        : i18n.translate('xpack.alertzero.trails.graph.reason.unrecognizedProposalStatusNoValue', {
            defaultMessage: 'Unrecognized proposal status',
          });
    }
    return isExecution
      ? i18n.translate('xpack.alertzero.trails.graph.reason.unrecognizedExecutionStatus', {
          defaultMessage: 'Unrecognized execution status "{status}"',
          values: { status: detail },
        })
      : i18n.translate('xpack.alertzero.trails.graph.reason.unrecognizedProposalStatus', {
          defaultMessage: 'Unrecognized proposal status "{status}"',
          values: { status: detail },
        });
  }
  return labelOrRaw(GRAPH_UNAVAILABLE_REASON_LABELS, reason);
};

export const GRAPH_NODE_TITLES = {
  detection_rule: i18n.translate('xpack.alertzero.trails.graph.node.detectionRule', {
    defaultMessage: 'Detection rule',
  }),
  alerts: i18n.translate('xpack.alertzero.trails.graph.node.alerts', {
    defaultMessage: 'Alerts',
  }),
  triage_batch: i18n.translate('xpack.alertzero.trails.graph.node.triageBatch', {
    defaultMessage: 'Triage run',
  }),
  evidence: i18n.translate('xpack.alertzero.trails.graph.node.evidence', {
    defaultMessage: 'Evidence',
  }),
  investigation: i18n.translate('xpack.alertzero.trails.graph.node.investigation', {
    defaultMessage: 'Investigation',
  }),
  proposal: i18n.translate('xpack.alertzero.trails.graph.node.proposal', {
    defaultMessage: 'Proposal',
  }),
  proposal_creation: i18n.translate('xpack.alertzero.trails.graph.node.proposalCreation', {
    defaultMessage: 'Proposal creation',
  }),
  review: i18n.translate('xpack.alertzero.trails.graph.node.review', {
    defaultMessage: 'Review run',
  }),
  outcome: i18n.translate('xpack.alertzero.trails.graph.node.outcome', {
    defaultMessage: 'Outcome',
  }),
  connector: i18n.translate('xpack.alertzero.trails.graph.node.connector', {
    defaultMessage: 'Connector',
  }),
} as const;

export const GRAPH_VERDICT_LABELS = {
  true_positive: i18n.translate('xpack.alertzero.trails.graph.verdict.truePositive', {
    defaultMessage: 'True positive',
  }),
  false_positive: i18n.translate('xpack.alertzero.trails.graph.verdict.falsePositive', {
    defaultMessage: 'False positive',
  }),
  inconclusive: i18n.translate('xpack.alertzero.trails.graph.verdict.inconclusive', {
    defaultMessage: 'Inconclusive',
  }),
  no_verdict: i18n.translate('xpack.alertzero.trails.graph.verdict.noVerdict', {
    defaultMessage: 'No verdict',
  }),
} as const;

export const GRAPH_DECISION_LABELS = {
  proposal_candidate: i18n.translate('xpack.alertzero.trails.graph.decision.proposalCandidate', {
    defaultMessage: 'Proposal candidate',
  }),
  below_floor: i18n.translate('xpack.alertzero.trails.graph.decision.belowFloor', {
    defaultMessage: 'Below the confidence floor',
  }),
  not_a_false_positive: i18n.translate('xpack.alertzero.trails.graph.decision.notFalsePositive', {
    defaultMessage: 'Not a false positive',
  }),
  failed: i18n.translate('xpack.alertzero.trails.graph.decision.failed', {
    defaultMessage: 'Decision failed',
  }),
} as const;

export const GRAPH_OUTCOME_LABELS = {
  closed_as_false_positive: i18n.translate('xpack.alertzero.trails.graph.outcome.closed', {
    defaultMessage: 'Closed as false positive',
  }),
  awaiting_decision: i18n.translate('xpack.alertzero.trails.graph.outcome.awaitingDecision', {
    defaultMessage: 'In progress: awaiting decision or action',
  }),
  expired: i18n.translate('xpack.alertzero.trails.graph.outcome.expired', {
    defaultMessage: 'Proposal expired',
  }),
  dismissed: i18n.translate('xpack.alertzero.trails.graph.outcome.dismissed', {
    defaultMessage: 'Proposal dismissed',
  }),
  rejected: i18n.translate('xpack.alertzero.trails.graph.outcome.rejected', {
    defaultMessage: 'Proposal rejected',
  }),
  action_failed: i18n.translate('xpack.alertzero.trails.graph.outcome.actionFailed', {
    defaultMessage: 'Action failed',
  }),
  no_action: i18n.translate('xpack.alertzero.trails.graph.outcome.noAction', {
    defaultMessage: 'No action taken',
  }),
  triage_failed: i18n.translate('xpack.alertzero.trails.graph.outcome.triageFailed', {
    defaultMessage: 'Triage failed',
  }),
} as const;

/** Labels of the cells in the details grid of a node card. */
export const GRAPH_DETAIL_LABELS = {
  status: i18n.translate('xpack.alertzero.trails.graph.detail.status', {
    defaultMessage: 'Status',
  }),
  rule: i18n.translate('xpack.alertzero.trails.graph.detail.rule', { defaultMessage: 'Rule' }),
  ruleId: i18n.translate('xpack.alertzero.trails.graph.detail.ruleId', {
    defaultMessage: 'Rule ID',
  }),
  severity: i18n.translate('xpack.alertzero.trails.graph.detail.severity', {
    defaultMessage: 'Severity',
  }),
  earlierAttempts: i18n.translate('xpack.alertzero.trails.graph.detail.earlierAttempts', {
    defaultMessage: 'Earlier attempts',
  }),
  duration: i18n.translate('xpack.alertzero.trails.graph.detail.duration', {
    defaultMessage: 'Duration',
  }),
  confidenceFloor: i18n.translate('xpack.alertzero.trails.graph.detail.confidenceFloor', {
    defaultMessage: 'Confidence floor',
  }),
  autonomy: i18n.translate('xpack.alertzero.trails.graph.detail.autonomy', {
    defaultMessage: 'Autonomy',
  }),
  alerts: i18n.translate('xpack.alertzero.trails.graph.detail.alerts', {
    defaultMessage: 'Alerts',
  }),
  category: i18n.translate('xpack.alertzero.trails.graph.detail.category', {
    defaultMessage: 'Category',
  }),
  confidence: i18n.translate('xpack.alertzero.trails.graph.detail.confidence', {
    defaultMessage: 'Confidence',
  }),
  expires: i18n.translate('xpack.alertzero.trails.graph.detail.expires', {
    defaultMessage: 'Expires',
  }),
  started: i18n.translate('xpack.alertzero.trails.graph.detail.started', {
    defaultMessage: 'Started',
  }),
  triggeredBy: i18n.translate('xpack.alertzero.trails.graph.detail.triggeredBy', {
    defaultMessage: 'Triggered by',
  }),
} as const;

/** The name of the proposal creation workflow, shown under the title of its node. */
export const GRAPH_PROPOSAL_CREATION_WORKFLOW_NAME = i18n.translate(
  'xpack.alertzero.trails.graph.proposalCreationWorkflowName',
  { defaultMessage: 'Create AlertZero proposal' }
);

export const getGraphAlertCountLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.graph.alertCount', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });

/** A duration as a value of a detail cell, such as `1 min 5 s`, or `18 h 45 min` from an hour on. */
export const getGraphDurationLabel = (durationMs: number): string => {
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) {
    return i18n.translate('xpack.alertzero.trails.graph.durationSeconds', {
      defaultMessage: '{seconds} s',
      values: { seconds: totalSeconds },
    });
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    return i18n.translate('xpack.alertzero.trails.graph.durationMinutes', {
      defaultMessage: '{minutes} min {seconds} s',
      values: { minutes: totalMinutes, seconds: totalSeconds % 60 },
    });
  }
  return i18n.translate('xpack.alertzero.trails.graph.durationHours', {
    defaultMessage: '{hours} h {minutes} min',
    values: { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 },
  });
};

/** The close button of the inline panel over the canvas. */
export const GRAPH_PANEL_CLOSE_LABEL = i18n.translate('xpack.alertzero.trails.graph.panel.close', {
  defaultMessage: 'Close',
});

/** The accessible name of the details button in the header of a card that opens a panel. */
export const getGraphPanelCueLabel = (title: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.panel.cueLabel', {
    defaultMessage: 'Show details of {title}',
    values: { title },
  });

/** The tooltip of the details button of a card. */
export const GRAPH_PANEL_CUE_TOOLTIP = i18n.translate(
  'xpack.alertzero.trails.graph.panel.cueTooltip',
  { defaultMessage: 'Show details' }
);

/** Switches the flyout from the graph to the Summary tab, which words the same facts. */
export const GRAPH_PANEL_READ_IN_SUMMARY = i18n.translate(
  'xpack.alertzero.trails.graph.panel.readInSummary',
  { defaultMessage: 'Read in Summary' }
);

/** The accessible name of the graph region in the flyout. */
export const GRAPH_REGION_LABEL = i18n.translate('xpack.alertzero.trails.graph.regionLabel', {
  defaultMessage: 'Trail graph',
});

/** The names of the focus targets the graph can jump between (the toolbar button and the Space key). */
export const GRAPH_FOCUS_LABELS = {
  alertGroup: i18n.translate('xpack.alertzero.trails.graph.focus.alertGroup', {
    defaultMessage: "Opened alert's group",
  }),
  origin: i18n.translate('xpack.alertzero.trails.graph.focus.origin', {
    defaultMessage: 'Start of the trail',
  }),
  proposalPending: i18n.translate('xpack.alertzero.trails.graph.focus.proposalPending', {
    defaultMessage: 'Proposal awaiting a decision',
  }),
  proposalExecuting: i18n.translate('xpack.alertzero.trails.graph.focus.proposalExecuting', {
    defaultMessage: 'Proposal action running',
  }),
  proposalInProgress: i18n.translate('xpack.alertzero.trails.graph.focus.proposalInProgress', {
    defaultMessage: 'Proposal in progress',
  }),
  proposalOpened: i18n.translate('xpack.alertzero.trails.graph.focus.proposalOpened', {
    defaultMessage: "Opened proposal's pipeline",
  }),
} as const;

export const GRAPH_SEVERITY_LABELS = {
  critical: i18n.translate('xpack.alertzero.trails.graph.severity.critical', {
    defaultMessage: 'Critical',
  }),
  high: i18n.translate('xpack.alertzero.trails.graph.severity.high', { defaultMessage: 'High' }),
  medium: i18n.translate('xpack.alertzero.trails.graph.severity.medium', {
    defaultMessage: 'Medium',
  }),
  low: i18n.translate('xpack.alertzero.trails.graph.severity.low', { defaultMessage: 'Low' }),
} as const;

/** One severity with its alert count, such as `High 3`; the severity is already translated. */
export const getGraphSeverityCountLabel = (severity: string, count: number): string =>
  i18n.translate('xpack.alertzero.trails.graph.severity.count', {
    defaultMessage: '{severity} {count, number}',
    values: { severity, count },
  });

/** Joins short labels the way the locale lists them (`High 3, Low 1` in English). */
export const joinGraphLabels = (labels: readonly string[]): string =>
  new Intl.ListFormat(i18n.getLocale(), { style: 'short', type: 'unit' }).format(labels);

/** The line under a classification title: its alert count and, when known, its confidence range. */
export const getGraphClassificationSubtitle = (
  alertCount: string,
  confidenceRange: string
): string =>
  i18n.translate('xpack.alertzero.trails.graph.classificationSubtitle', {
    defaultMessage: '{alertCount} · {confidenceRange}',
    values: { alertCount, confidenceRange },
  });

export const getGraphConfidenceRangeLabel = (min: string, max: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.confidenceRange', {
    defaultMessage: 'Confidence {min} to {max}',
    values: { min, max },
  });

export const GRAPH_DECISION_TEXT = {
  mint: i18n.translate('xpack.alertzero.trails.graph.decisionText.mint', {
    defaultMessage: 'A new proposal is opened for this group.',
  }),
  join: i18n.translate('xpack.alertzero.trails.graph.decisionText.join', {
    defaultMessage: 'This group joins a proposal that is already open.',
  }),
  proposalCandidate: i18n.translate('xpack.alertzero.trails.graph.decisionText.candidate', {
    defaultMessage: 'Eligible for a closure proposal.',
  }),
  belowFloorNoNumbers: i18n.translate('xpack.alertzero.trails.graph.decisionText.belowFloor', {
    defaultMessage: 'Not proposed: below the confidence floor.',
  }),
  notFalsePositive: i18n.translate('xpack.alertzero.trails.graph.decisionText.notFalsePositive', {
    defaultMessage: 'Not eligible for a closure proposal.',
  }),
  failed: i18n.translate('xpack.alertzero.trails.graph.decisionText.failed', {
    defaultMessage: 'The decision could not be made.',
  }),
} as const;

export const getGraphBelowFloorLabel = (confidence: string, floor: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.decisionText.belowFloorValues', {
    defaultMessage: 'Not proposed: lowest confidence {confidence} is below the floor of {floor}.',
    values: { confidence, floor },
  });

export const GRAPH_PROPOSAL_PENDING_CREATION = i18n.translate(
  'xpack.alertzero.trails.graph.proposalPendingCreation',
  { defaultMessage: 'The proposal does not exist yet: its review has not started.' }
);

/** The short hint in the Expires cell; `GRAPH_PROPOSAL_PAST_EXPIRY` is its tooltip. */
export const GRAPH_PROPOSAL_PAST_EXPIRY_HINT = i18n.translate(
  'xpack.alertzero.trails.graph.proposalPastExpiryHint',
  { defaultMessage: 'Past expiry' }
);

export const GRAPH_PROPOSAL_PAST_EXPIRY = i18n.translate(
  'xpack.alertzero.trails.graph.proposalPastExpiry',
  { defaultMessage: 'Past its expiry time and still pending.' }
);

export const GRAPH_PROPOSAL_EARLIER_BATCH = i18n.translate(
  'xpack.alertzero.trails.graph.proposalEarlierBatch',
  { defaultMessage: 'Opened by an earlier triage run.' }
);

export const getGraphProposalOtherAlertsLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.graph.proposalOtherAlerts', {
    defaultMessage:
      '{count, plural, one {# alert from other triage runs} other {# alerts from other triage runs}}',
    values: { count },
  });

/* Alert rows and the group card */

export const getGraphShowAllLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.graph.group.showAll', {
    defaultMessage: 'Show all {count} alerts',
    values: { count },
  });

export const GRAPH_GROUP_POPOVER_TITLE = i18n.translate(
  'xpack.alertzero.trails.graph.group.popoverTitle',
  { defaultMessage: 'Alerts in this group' }
);

export const GRAPH_GROUP_VIEW_ALERTS = i18n.translate(
  'xpack.alertzero.trails.graph.group.viewAlerts',
  { defaultMessage: 'View in Alerts' }
);

export const getGraphAlertIdTooltip = (id: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.group.alertIdTooltip', {
    defaultMessage: 'Alert {id}',
    values: { id },
  });

export const getGraphAlertConfidence = (confidence: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.group.alertConfidence', {
    defaultMessage: 'Confidence {confidence}',
    values: { confidence },
  });

export const GRAPH_GROUP_RATIONALE_ARIA = i18n.translate(
  'xpack.alertzero.trails.graph.group.rationaleAria',
  { defaultMessage: 'Rationale' }
);

export const getGraphOpenAlertLabel = (id: string): string =>
  i18n.translate('xpack.alertzero.trails.graph.group.openAlert', {
    defaultMessage: 'Open alert {id}',
    values: { id },
  });

/* Flyout */

export const FLYOUT_TITLE = i18n.translate('xpack.alertzero.trails.flyout.title', {
  defaultMessage: 'Alert triage trail',
});

export const getFlyoutRuleTitle = (ruleName: string): string =>
  i18n.translate('xpack.alertzero.trails.flyout.ruleTitle', {
    defaultMessage: 'Trail for {ruleName}',
    values: { ruleName },
  });

export const getFlyoutBatchReference = (batchExecutionId: string): string =>
  i18n.translate('xpack.alertzero.trails.flyout.batchReference', {
    defaultMessage: 'Triage run {batchExecutionId}',
    values: { batchExecutionId },
  });

export const getFlyoutAlertReference = (alertId: string): string =>
  i18n.translate('xpack.alertzero.trails.flyout.alertReference', {
    defaultMessage: 'Alert {alertId}',
    values: { alertId },
  });

export const FLYOUT_TABS_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.trails.flyout.tabsAriaLabel',
  {
    defaultMessage: 'Trail views',
  }
);

export const FLYOUT_TAB_SUMMARY = i18n.translate('xpack.alertzero.trails.flyout.tabSummary', {
  defaultMessage: 'Summary',
});

export const FLYOUT_TAB_GRAPH = i18n.translate('xpack.alertzero.trails.flyout.tabGraph', {
  defaultMessage: 'Full trail',
});

export const FLYOUT_LOADING = i18n.translate('xpack.alertzero.trails.flyout.loading', {
  defaultMessage: 'Loading trail…',
});

export const FLYOUT_ERROR_TITLE = i18n.translate('xpack.alertzero.trails.flyout.errorTitle', {
  defaultMessage: "The trail couldn't be loaded",
});

export const FLYOUT_ERROR_BODY = i18n.translate('xpack.alertzero.trails.flyout.errorBody', {
  defaultMessage: 'Try again in a moment.',
});

export const FLYOUT_RETRY = i18n.translate('xpack.alertzero.trails.flyout.retry', {
  defaultMessage: 'Try again',
});

export const FLYOUT_UNAVAILABLE = {
  not_found: {
    title: i18n.translate('xpack.alertzero.trails.flyout.notFoundTitle', {
      defaultMessage: 'No triage run found',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.notFoundBody', {
      defaultMessage:
        'No triage run that handled this alert could be found. It may be older than the retained execution history.',
    }),
  },
  not_triaged: {
    title: i18n.translate('xpack.alertzero.trails.flyout.notTriagedTitle', {
      defaultMessage: 'This alert has not been triaged',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.notTriagedBody', {
      defaultMessage: 'AlertZero has not picked this alert up, so there is no trail to show.',
    }),
  },
  pending: {
    title: i18n.translate('xpack.alertzero.trails.flyout.pendingTitle', {
      defaultMessage: 'Triage is still pending',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.pendingBody', {
      defaultMessage:
        'This alert is queued for triage. Its trail appears once a triage run starts.',
    }),
  },
  failed: {
    title: i18n.translate('xpack.alertzero.trails.flyout.failedTitle', {
      defaultMessage: 'Triage failed for this alert',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.failedBody', {
      defaultMessage: 'The triage run did not finish, so no trail is available for this alert.',
    }),
  },
  forbidden: {
    title: i18n.translate('xpack.alertzero.trails.flyout.forbiddenTitle', {
      defaultMessage: 'You cannot view this trail',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.forbiddenBody', {
      defaultMessage: 'Your role does not give access to the data this trail is built from.',
    }),
  },
} as const;

/**
 * The copy for a trail opened by its triage run (the `?trail=` path): it speaks of the run, where
 * {@link FLYOUT_UNAVAILABLE} speaks of an alert. Only these two reasons can occur on that path.
 */
export const FLYOUT_UNAVAILABLE_BATCH = {
  not_found: {
    title: i18n.translate('xpack.alertzero.trails.flyout.batchNotFoundTitle', {
      defaultMessage: 'This triage run was not found',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.batchNotFoundBody', {
      defaultMessage:
        'The triage run could not be found. It may be older than the retained execution history, or the link may not name a triage run.',
    }),
  },
  forbidden: {
    title: i18n.translate('xpack.alertzero.trails.flyout.batchForbiddenTitle', {
      defaultMessage: 'You cannot view this triage run',
    }),
    body: i18n.translate('xpack.alertzero.trails.flyout.batchForbiddenBody', {
      defaultMessage:
        'Your role does not give access to this triage run or to the data its trail is built from.',
    }),
  },
} as const;

export const FLYOUT_UNAVAILABLE_UNKNOWN = {
  title: i18n.translate('xpack.alertzero.trails.flyout.unknownTitle', {
    defaultMessage: 'No trail available',
  }),
  body: i18n.translate('xpack.alertzero.trails.flyout.unknownBody', {
    defaultMessage: 'This trail could not be resolved.',
  }),
} as const;

/* Pin */

export const getPinAlertLabel = (id: string): string =>
  i18n.translate('xpack.alertzero.trails.pin.pinAlert', {
    defaultMessage: 'Pin alert {id}',
    values: { id },
  });

export const PIN_ALERT_TOOLTIP = i18n.translate('xpack.alertzero.trails.pin.pinTooltip', {
  defaultMessage: 'Pin this alert to follow its path',
});

export const UNPIN_ALERT_TOOLTIP = i18n.translate('xpack.alertzero.trails.pin.unpinTooltip', {
  defaultMessage: 'Unpin this alert',
});

/** The accessible name of the pin mark on the card of the pinned alert. */
export const PIN_MARK_LABEL = i18n.translate('xpack.alertzero.trails.pin.mark', {
  defaultMessage: 'Pinned alert',
});

/** The accessible name of the header chip that names the pinned alert. */
export const PIN_CHIP_REGION_LABEL = i18n.translate('xpack.alertzero.trails.pin.chipRegion', {
  defaultMessage: 'Pinned alert',
});

export const PIN_CHIP_UNPIN_LABEL = i18n.translate('xpack.alertzero.trails.pin.chipUnpin', {
  defaultMessage: 'Unpin alert',
});

export const PIN_ONLY_PATH_LABEL = i18n.translate('xpack.alertzero.trails.pin.onlyPath', {
  defaultMessage: "Show only this alert's path",
});
