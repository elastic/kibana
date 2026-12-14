/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const FLYOUT_TITLE = i18n.translate('xpack.evals.transcriptView.flyoutTitle', {
  defaultMessage: 'Transcript',
});

export const getFlyoutSubtitle = (exampleId: string, repetition: number) =>
  i18n.translate('xpack.evals.transcriptView.flyoutSubtitle', {
    defaultMessage: 'Example {exampleId}, repetition {repetition}',
    values: { exampleId, repetition: repetition + 1 },
  });

export const LOAD_ERROR = i18n.translate('xpack.evals.transcriptView.loadError', {
  defaultMessage: 'Could not load the transcript',
});

export const NO_TRANSCRIPT = i18n.translate('xpack.evals.transcriptView.noTranscript', {
  defaultMessage: 'No transcript was stored for this repetition.',
});

export const getConversationTitle = (conversationId: string) =>
  i18n.translate('xpack.evals.transcriptView.conversationTitle', {
    defaultMessage: 'Conversation {conversationId}',
    values: { conversationId },
  });

export const getTurnTitle = (index: number, turnId: string) =>
  i18n.translate('xpack.evals.transcriptView.turnTitle', {
    defaultMessage: 'Turn {number} ({turnId})',
    values: { number: index + 1, turnId },
  });

export const USER_LABEL = i18n.translate('xpack.evals.transcriptView.userLabel', {
  defaultMessage: 'User',
});

export const AGENT_LABEL = i18n.translate('xpack.evals.transcriptView.agentLabel', {
  defaultMessage: 'Agent',
});

export const NO_REPLY = i18n.translate('xpack.evals.transcriptView.noReply', {
  defaultMessage: 'No reply',
});

export const getToolCallsLabel = (count: number) =>
  i18n.translate('xpack.evals.transcriptView.toolCallsLabel', {
    defaultMessage: '{count, plural, one {# step} other {# steps}}',
    values: { count },
  });

export const TRUNCATED_BADGE = i18n.translate('xpack.evals.transcriptView.truncatedBadge', {
  defaultMessage: 'Shortened',
});

export const TRUNCATED_TOOLTIP = i18n.translate('xpack.evals.transcriptView.truncatedTooltip', {
  defaultMessage: 'Large step contents were shortened to fit the transcript size limit.',
});

export const getStatusBadge = (status: string) =>
  i18n.translate('xpack.evals.transcriptView.statusBadge', {
    defaultMessage:
      '{status, select, failed {Failed} aborted {Stopped at deadline} other {{status}}}',
    values: { status },
  });

export const getFailureTitle = (phase: string) =>
  i18n.translate('xpack.evals.transcriptView.failureTitle', {
    defaultMessage:
      'The run failed {phase, select, setup {during setup} agent_call {calling the agent} next_message {choosing the next message} teardown {in the after-example hook} other {}}',
    values: { phase },
  });

export const getTraceButtonLabel = (traceId: string) =>
  i18n.translate('xpack.evals.transcriptView.traceButtonLabel', {
    defaultMessage: 'View trace {traceId}',
    values: { traceId },
  });

export const TURN_SCORES_LABEL = i18n.translate('xpack.evals.transcriptView.turnScoresLabel', {
  defaultMessage: 'Turn scores',
});

export const SCORE_NOT_AVAILABLE = i18n.translate('xpack.evals.transcriptView.scoreNotAvailable', {
  defaultMessage: 'N/A',
});

export const COLUMN_TURN = i18n.translate('xpack.evals.transcriptView.columnTurn', {
  defaultMessage: 'Turn',
});

export const COLUMN_SCORE = i18n.translate('xpack.evals.transcriptView.columnScore', {
  defaultMessage: 'Score',
});

export const COLUMN_LABEL = i18n.translate('xpack.evals.transcriptView.columnLabel', {
  defaultMessage: 'Label',
});
