/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { CONNECTOR_SOURCE_OPTIONS_LIMIT } from '../../queries/episode_connector_source_options_query';

/** --- Inline filter popover --- */
export const INLINE_FILTER_POPOVER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.inlineFilterPopoverAriaLabel',
  {
    defaultMessage: 'Filter options',
  }
);

/** --- Tag filter --- */
export const TAG_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.tagFilter.allTagsAriaLabel',
  {
    defaultMessage: 'Tags filter',
  }
);

export const TAG_FILTER_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.tagFilter.allTagsLabel',
  {
    defaultMessage: 'Tags',
  }
);

export const TAG_FILTER_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.alertingV2EpisodesUi.tagFilter.alertAndRuleTagsSearchPlaceholder',
  {
    defaultMessage: 'Search alert and rule tags…',
  }
);

export const TAG_FILTER_INCOMPLETE = i18n.translate(
  'xpack.alertingV2EpisodesUi.tagFilter.incompleteTags',
  {
    defaultMessage: "Some tags couldn't be loaded.",
  }
);

export const TAG_FILTER_NO_MATCH = i18n.translate(
  'xpack.alertingV2EpisodesUi.tagFilter.noMatchingTags',
  {
    defaultMessage: 'No matching tags',
  }
);

/** --- Rule filter --- */
export const RULE_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleFilter.ariaLabel',
  {
    defaultMessage: 'Rule filter',
  }
);

export const RULE_FILTER_LABEL = i18n.translate('xpack.alertingV2EpisodesUi.ruleFilter.label', {
  defaultMessage: 'Rule',
});

export const RULE_FILTER_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleFilter.searchPlaceholder',
  {
    defaultMessage: 'Search rules…',
  }
);

export const RULE_FILTER_NO_MATCH = i18n.translate(
  'xpack.alertingV2EpisodesUi.ruleFilter.noMatch',
  {
    defaultMessage: 'No matching rules',
  }
);

/** --- Assignee filter --- */
export const ASSIGNEE_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeFilter.ariaLabel',
  {
    defaultMessage: 'Assignee filter',
  }
);

export const ASSIGNEE_FILTER_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeFilter.label',
  {
    defaultMessage: 'Assignee',
  }
);

export const ASSIGNEE_FILTER_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeFilter.searchPlaceholder',
  {
    defaultMessage: 'Search users...',
  }
);

export const ASSIGNEE_FILTER_NO_MATCH = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeFilter.noMatch',
  {
    defaultMessage: 'No matching users',
  }
);

export const ASSIGNEE_FILTER_BULK_GET_ERROR_TITLE = i18n.translate(
  'xpack.alertingV2EpisodesUi.assigneeFilter.bulkGetErrorTitle',
  {
    defaultMessage: 'Failed to load assignee profiles',
  }
);

/** --- Status filter --- */
export const STATUS_FILTER_ACTIVE_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.statusFilter.activeLabel',
  {
    defaultMessage: 'Active',
  }
);

export const STATUS_FILTER_RECOVERING_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.statusFilter.recoveringLabel',
  {
    defaultMessage: 'Recovering',
  }
);

export const STATUS_FILTER_PENDING_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.statusFilter.pendingLabel',
  {
    defaultMessage: 'Pending',
  }
);

export const STATUS_FILTER_INACTIVE_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.statusFilter.inactiveLabel',
  {
    defaultMessage: 'Inactive',
  }
);

export const STATUS_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.statusFilter.ariaLabel',
  {
    defaultMessage: 'Status filter',
  }
);

export const STATUS_FILTER_LABEL = i18n.translate('xpack.alertingV2EpisodesUi.statusFilter.label', {
  defaultMessage: 'Status',
});

export const STATUS_FILTER_NO_MATCH = i18n.translate(
  'xpack.alertingV2EpisodesUi.statusFilter.noMatch',
  {
    defaultMessage: 'No matching statuses',
  }
);

/** --- Severity filter --- */
export const SEVERITY_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.severityFilter.ariaLabel',
  {
    defaultMessage: 'Severity filter',
  }
);

export const SEVERITY_FILTER_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.severityFilter.label',
  {
    defaultMessage: 'Severity',
  }
);

export const SEVERITY_FILTER_NONE_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.severityFilter.noneLabel',
  {
    defaultMessage: 'No severity',
  }
);

export const SEVERITY_FILTER_NO_MATCH = i18n.translate(
  'xpack.alertingV2EpisodesUi.severityFilter.noMatch',
  {
    defaultMessage: 'No matching severities',
  }
);

/** --- Source filter --- */
export const SOURCE_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2EpisodesUi.sourceFilter.ariaLabel',
  {
    defaultMessage: 'Source filter',
  }
);

export const SOURCE_FILTER_LABEL = i18n.translate('xpack.alertingV2EpisodesUi.sourceFilter.label', {
  defaultMessage: 'Source',
});

export const SOURCE_FILTER_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.alertingV2EpisodesUi.sourceFilter.searchPlaceholder',
  {
    defaultMessage: 'Search sources…',
  }
);

export const SOURCE_FILTER_NO_MATCH = i18n.translate(
  'xpack.alertingV2EpisodesUi.sourceFilter.noMatch',
  {
    defaultMessage: 'No matching sources',
  }
);

export const SOURCE_FILTER_LOAD_ERROR = i18n.translate(
  'xpack.alertingV2EpisodesUi.sourceFilter.loadErrorMessage',
  {
    defaultMessage: "Couldn't load connector sources",
  }
);

export const SOURCE_FILTER_TRUNCATED = i18n.translate(
  'xpack.alertingV2EpisodesUi.sourceFilter.truncatedLabel',
  {
    defaultMessage: 'Showing the first {limit} sources',
    values: { limit: CONNECTOR_SOURCE_OPTIONS_LIMIT },
  }
);
