/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useDiscoveryCreatesRules } from '../../../data/maintenance/use_significant_events_maintenance';

/** What the knowledge indicator page calls linking a query for detection, and undoing it. */
export interface QueryLinkCopy {
  action: string;
  bulkAction: string;
  successToast: string;
  errorToast: string;
  alreadyLinked: string;
  bulkSuccessToast: string;
  bulkPartialToast: string;
  bulkErrorToast: string;
  ineligible: string;
  /**
   * The flyout's action on a linked query, which unlinks it and deletes any Discovery rule left
   * behind. Without it the flyout keeps its delete copy, since there that rule is what goes.
   */
  unlink?: {
    action: string;
    modalTitle: string;
    consequence: string;
    confirm: string;
    successToast: string;
    errorToast: string;
  };
}

/** Discovery turns a promoted query into a rule. */
export const PROMOTE_COPY: QueryLinkCopy = {
  action: i18n.translate('xpack.nightshift.knowledge.knowledgeIndicatorActions.promoteLabel', {
    defaultMessage: 'Promote',
  }),
  bulkAction: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.promoteSelectedLabel',
    { defaultMessage: 'Promote selected' }
  ),
  successToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicatorActions.promoteSuccessToast',
    { defaultMessage: 'Knowledge indicator promoted' }
  ),
  errorToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicatorActions.promoteErrorToast',
    { defaultMessage: 'Failed to promote knowledge indicator' }
  ),
  alreadyLinked: i18n.translate(
    'xpack.nightshift.knowledge.queriesTable.promoteQueryAlreadyPromoted',
    { defaultMessage: 'Query is already promoted' }
  ),
  bulkSuccessToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.bulkPromoteSuccessToastTitle',
    { defaultMessage: 'Queries promoted' }
  ),
  bulkPartialToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.bulkPromotePartialToastTitle',
    { defaultMessage: 'Some queries could not be promoted' }
  ),
  bulkErrorToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.bulkPromoteErrorTitle',
    { defaultMessage: 'Failed to promote selected queries' }
  ),
  ineligible: i18n.translate(
    'xpack.nightshift.knowledge.queriesTable.notFilterOnlyPromoteDisabled',
    {
      defaultMessage:
        'Only filter-only queries can be promoted. Rewrite the query as FROM … | WHERE … without other commands.',
    }
  ),
};

/** Discovery creates no rules here, so a promoted query is only watched by the detection engine. */
export const WATCH_COPY: QueryLinkCopy = {
  action: i18n.translate('xpack.nightshift.knowledge.knowledgeIndicatorActions.watchLabel', {
    defaultMessage: 'Watch',
  }),
  bulkAction: i18n.translate('xpack.nightshift.knowledge.knowledgeIndicators.watchSelectedLabel', {
    defaultMessage: 'Watch selected',
  }),
  successToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicatorActions.watchSuccessToast',
    { defaultMessage: 'Watching knowledge indicator' }
  ),
  errorToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicatorActions.watchErrorToast',
    { defaultMessage: 'Failed to watch knowledge indicator' }
  ),
  alreadyLinked: i18n.translate('xpack.nightshift.knowledge.queriesTable.queryAlreadyWatched', {
    defaultMessage: 'Query is already watched',
  }),
  bulkSuccessToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.bulkWatchSuccessToastTitle',
    { defaultMessage: 'Watching queries' }
  ),
  bulkPartialToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.bulkWatchPartialToastTitle',
    { defaultMessage: 'Some queries could not be watched' }
  ),
  bulkErrorToast: i18n.translate(
    'xpack.nightshift.knowledge.knowledgeIndicators.bulkWatchErrorTitle',
    { defaultMessage: 'Failed to watch selected queries' }
  ),
  ineligible: i18n.translate('xpack.nightshift.knowledge.queriesTable.notFilterOnlyWatchDisabled', {
    defaultMessage:
      'Only filter-only queries can be watched. Rewrite the query as FROM … | WHERE … without other commands.',
  }),
  unlink: {
    action: i18n.translate(
      'xpack.nightshift.knowledge.knowledgeIndicatorActions.stopWatchingLabel',
      { defaultMessage: 'Stop watching' }
    ),
    modalTitle: i18n.translate(
      'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.stopWatchingModalTitle',
      { defaultMessage: 'Stop watching this knowledge indicator?' }
    ),
    consequence: i18n.translate(
      'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.stopWatchingConsequence',
      {
        defaultMessage:
          'The knowledge indicator stays, and nothing watches it anymore. You can watch it again at any time.',
      }
    ),
    confirm: i18n.translate(
      'xpack.nightshift.knowledge.deleteTableItemsModal.stopWatchingButtonLabel',
      { defaultMessage: 'Stop watching' }
    ),
    successToast: i18n.translate(
      'xpack.nightshift.knowledge.knowledgeIndicatorActions.stopWatchingSuccessToast',
      { defaultMessage: 'Stopped watching knowledge indicator' }
    ),
    errorToast: i18n.translate(
      'xpack.nightshift.knowledge.knowledgeIndicatorActions.stopWatchingErrorToast',
      { defaultMessage: 'Failed to stop watching knowledge indicator' }
    ),
  },
};

/**
 * The copy for the space: "Watch" once Discovery creates no rules there (its key is off or the
 * space is handed over to the detection engine), "Promote" otherwise. Temporary: goes away with
 * the legacy Significant Events cleanup.
 */
export const useQueryLinkCopy = (): QueryLinkCopy =>
  useDiscoveryCreatesRules() ? PROMOTE_COPY : WATCH_COPY;
