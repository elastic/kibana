/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { once } from 'lodash';

/**
 * Event types.
 */
export const ESQL_LOOKUP_JOIN_ACTION_SHOWN = 'esql.lookup_action_shown';
export const ESQL_SUGGESTIONS_WITH_CUSTOM_COMMAND_SHOWN =
  'esql.suggestions_with_custom_command_shown';
export const ESQL_QUERY_HISTORY_OPENED = 'esql.query_history_opened';
export const ESQL_QUERY_HISTORY_CLICKED = 'esql.query_history_clicked';
export const ESQL_STARRED_QUERY_CLICKED = 'esql.starred_query_clicked';
export const ESQL_QUERY_SUBMITTED = 'esql.query_submitted';
export const ESQL_RECOMMENDED_QUERY_CLICKED = 'esql.recommended_query_clicked';
export const ESQL_CONTROL_FLYOUT_OPENED = 'esql.control_flyout_opened';
export const ESQL_CONTROL_CANCELLED = 'esql.control_cancelled';
export const ESQL_CONTROL_SAVED = 'esql.control_saved';
export const ESQL_RESOURCE_BROWSER_OPENED = 'esql.resource_browser_opened';
export const ESQL_RESOURCE_BROWSER_ITEM_TOGGLED = 'esql.resource_browser_item_toggled';
export const ESQL_VIEW_SELECTED = 'esql.view_selected';
export const ESQL_VIEW_CREATED = 'esql.view_created';
export const ESQL_VISOR_NL_SUBMITTED = 'esql.visor_nl_submitted';
export const ESQL_VISOR_NL_REVIEWED = 'esql.visor_nl_reviewed';
export const ESQL_VISOR_NL_COMPLETED = 'esql.visor_nl_completed';
export const ESQL_COMMENT_TO_ESQL_SUBMITTED = 'esql.comment_to_esql_submitted';
export const ESQL_COMMENT_TO_ESQL_REVIEWED = 'esql.comment_to_esql_reviewed';
export const ESQL_FIX_WITH_AI_SUBMITTED = 'esql.fix_with_ai_submitted';
export const ESQL_FIX_WITH_AI_REVIEWED = 'esql.fix_with_ai_reviewed';

/**
 * Registers the esql editor analytics events.
 * This function is wrapped in `once` to ensure that the events are registered only once.
 */
export const registerESQLEditorAnalyticsEvents = once((analytics: AnalyticsServiceSetup) => {
  // Triggered when a Lookup Join index editor actions is shown to the user inside the ES|QL editor.
  analytics.registerEventType({
    eventType: ESQL_LOOKUP_JOIN_ACTION_SHOWN,
    schema: {
      trigger_action: {
        type: 'keyword',
        _meta: {
          description: 'The lookup index action shown. Possible values are: create|edit|read',
        },
      },
      trigger_source: {
        type: 'keyword',
        _meta: {
          description:
            'The way how the index editor action has been triggered. Possible values are: esql_hover|esql_autocomplete',
        },
      },
      highest_privilege: {
        type: 'keyword',
        _meta: {
          description:
            'The higher privilege the user has for this index. Possible values are: create|edit|read',
        },
      },
    },
  });
  analytics.registerEventType({
    eventType: ESQL_SUGGESTIONS_WITH_CUSTOM_COMMAND_SHOWN,
    schema: {
      command_ids: {
        type: 'array',
        items: {
          type: 'keyword',
          _meta: {
            description: 'The command id attached to the suggestion item',
          },
        },
        _meta: {
          description: 'List of commands ids suggested',
        },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_QUERY_HISTORY_OPENED,
    schema: {},
  });
  analytics.registerEventType({
    eventType: ESQL_QUERY_HISTORY_CLICKED,
    schema: {},
  });
  analytics.registerEventType({
    eventType: ESQL_STARRED_QUERY_CLICKED,
    schema: {},
  });
  analytics.registerEventType({
    eventType: ESQL_QUERY_SUBMITTED,
    schema: {
      query_source: {
        type: 'keyword',
        _meta: {
          description:
            'The source of the execution. Possible values are: manual|help|history|starred|autocomplete|quick_search_kql|quick_search_nl|search_button|time_filter',
        },
      },
      query_length: {
        type: 'keyword',
        _meta: { description: 'The length of the query.' },
      },
      query_lines: {
        type: 'keyword',
        _meta: { description: 'The number of lines in the query.' },
      },
      anti_limit_before_aggregate: {
        type: 'boolean',
        _meta: { description: 'Whether the query had a LIMIT before the aggregation.' },
      },
      anti_missing_sort_before_limit: {
        type: 'boolean',
        _meta: { description: 'Whether the query was missing a SORT before a LIMIT.' },
      },
    },
  });
  analytics.registerEventType({
    eventType: ESQL_RECOMMENDED_QUERY_CLICKED,
    schema: {
      trigger_source: {
        type: 'keyword',
        _meta: {
          description:
            'The UI surface where the recommendation was shown. Possible values are: help|autocomplete',
        },
      },
      recommended_query: {
        type: 'keyword',
        _meta: {
          description: 'The label of the recommended query that was clicked',
        },
      },
    },
  });
  analytics.registerEventType({
    eventType: ESQL_CONTROL_FLYOUT_OPENED,
    schema: {
      prefilled: {
        type: 'boolean',
        _meta: {
          description: 'Whether the control configuration was prefilled from the context.',
        },
      },
      control_kind: {
        type: 'keyword',
        _meta: {
          description:
            'The type of control that is about to be created. Possible values are: multi_values|time_literal|fields|values|functions',
        },
      },
      trigger_source: {
        type: 'keyword',
        _meta: {
          description:
            'The way how the control flyout was opened. Possible values are: question_mark|smart_suggestion',
        },
      },
      query_length: {
        type: 'keyword',
        _meta: {
          description: 'The length of the query when the control configuration was opened.',
        },
      },
      query_lines: {
        type: 'keyword',
        _meta: {
          description:
            'The number of lines in the query when the control configuration was opened.',
        },
      },
    },
  });
  analytics.registerEventType({
    eventType: ESQL_CONTROL_CANCELLED,
    schema: {
      control_kind: {
        type: 'keyword',
        _meta: {
          description:
            'The type of control that was being created. Possible values are: multi_values|time_literal|fields|values|functions',
        },
      },
      reason: {
        type: 'keyword',
        _meta: {
          description:
            'The reason why the control configuration was cancelled. Possible value is: cancel_button',
        },
      },
    },
  });
  analytics.registerEventType({
    eventType: ESQL_CONTROL_SAVED,
    schema: {
      control_kind: {
        type: 'keyword',
        _meta: {
          description:
            'The type of control that was created. Possible values are: multi_values|time_literal|fields|values|functions',
        },
      },
      trigger_source: {
        type: 'keyword',
        _meta: {
          description:
            'The way how the control flyout was opened. Possible values are: question_mark|smart_suggestion',
        },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_RESOURCE_BROWSER_OPENED,
    schema: {
      browser_type: {
        type: 'keyword',
        _meta: {
          description: 'Which resource browser was opened. Possible values: data_sources|fields',
        },
      },
      opened_from: {
        type: 'keyword',
        _meta: {
          description: 'Where the browser was opened from. Possible values: autocomplete|badge',
        },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_RESOURCE_BROWSER_ITEM_TOGGLED,
    schema: {
      browser_type: {
        type: 'keyword',
        _meta: { description: 'Which resource browser emitted the toggle. data_sources|fields' },
      },
      opened_from: {
        type: 'keyword',
        _meta: { description: 'Where the browser was opened from. autocomplete|badge' },
      },
      action: {
        type: 'keyword',
        _meta: { description: 'Whether the item was added or removed. add|remove' },
      },
    },
  });

  // Registered here rather than in the esql_views plugin: views can be created from the editor
  // even when the Stack Management UI is disabled, and this registration always runs.
  analytics.registerEventType({
    eventType: ESQL_VIEW_CREATED,
    schema: {
      source: {
        type: 'keyword',
        _meta: {
          description:
            'The UI control the view was created from. Possible values are: editor_menu|query_history|stack_management',
        },
      },
      has_description: {
        type: 'boolean',
        _meta: { description: 'Whether the created view has a description.' },
      },
      query_length: {
        type: 'long',
        _meta: { description: 'Character count of the query of the created view.' },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_VIEW_SELECTED,
    schema: {
      source: {
        type: 'keyword',
        _meta: {
          description: 'The UI control the view was selected from, e.g. resource_browser.',
        },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_VISOR_NL_SUBMITTED,
    schema: {
      nl_length: {
        type: 'long',
        _meta: { description: 'Character count of the natural language instruction.' },
      },
      context_query_length: {
        type: 'long',
        _meta: { description: 'Character count of the current ES|QL query sent as context.' },
      },
      success: {
        type: 'boolean',
        _meta: { description: 'Whether the LLM returned a query successfully.' },
      },
      error_code: {
        type: 'keyword',
        _meta: { optional: true, description: 'HTTP status code as string on failure.' },
      },
      duration_ms: {
        type: 'long',
        _meta: { description: 'Milliseconds from submit to result.' },
      },
      generated_query_length: {
        type: 'long',
        _meta: {
          optional: true,
          description: 'Character count of the generated query on success.',
        },
      },
    },
  });

  // Sent once per Visor submission, whatever the result, including Stop and network errors.
  analytics.registerEventType({
    eventType: ESQL_VISOR_NL_COMPLETED,
    schema: {
      outcome: {
        type: 'keyword',
        _meta: {
          description:
            'What the user got. applied|unchanged|empty|failed|network_error|aborted. unchanged: the generated query equals the current one.',
        },
      },
      status: {
        type: 'keyword',
        _meta: {
          optional: true,
          description:
            'Server validation status of the generated query on a 200. valid|invalid|no_query',
        },
      },
      error_code: {
        type: 'keyword',
        _meta: {
          optional: true,
          description: 'Server error code from the error response, e.g. source_not_determined.',
        },
      },
      http_status: {
        type: 'long',
        _meta: {
          optional: true,
          description: 'HTTP status of a failed response, including proxy errors.',
        },
      },
      duration_ms: {
        type: 'long',
        _meta: { description: 'Milliseconds from submit to result.' },
      },
      context_query_length: {
        type: 'long',
        _meta: { description: 'Character count of the current ES|QL query sent as context.' },
      },
      attempts: {
        type: 'long',
        _meta: { optional: true, description: 'Number of query generations on the server.' },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_VISOR_NL_REVIEWED,
    schema: {
      action: {
        type: 'keyword',
        _meta: { description: 'User decision on the generated query. accept|reject' },
      },
      lines_changed: {
        type: 'long',
        _meta: { description: 'Number of lines in the generated suggestion.' },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_COMMENT_TO_ESQL_SUBMITTED,
    schema: {
      nl_length: {
        type: 'long',
        _meta: { description: 'Character count of the comment instruction.' },
      },
      is_completion: {
        type: 'boolean',
        _meta: {
          description: 'True when the editor already has non-comment ES|QL code (append mode).',
        },
      },
      context_query_length: {
        type: 'long',
        _meta: { description: 'Character count of non-comment code sent as context.' },
      },
      success: {
        type: 'boolean',
        _meta: { description: 'Whether the LLM returned code successfully.' },
      },
      error_code: {
        type: 'keyword',
        _meta: { optional: true, description: 'HTTP status code as string on failure.' },
      },
      duration_ms: {
        type: 'long',
        _meta: { description: 'Milliseconds from trigger to result.' },
      },
      generated_line_count: {
        type: 'long',
        _meta: { optional: true, description: 'Number of lines generated on success.' },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_COMMENT_TO_ESQL_REVIEWED,
    schema: {
      action: {
        type: 'keyword',
        _meta: { description: 'User decision on the generated code. accept|reject' },
      },
      lines_generated: {
        type: 'long',
        _meta: { description: 'Number of lines in the generated suggestion.' },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_FIX_WITH_AI_SUBMITTED,
    schema: {
      error_code: {
        type: 'keyword',
        _meta: { optional: true, description: 'ES|QL error code that triggered the fix.' },
      },
      query_length: {
        type: 'long',
        _meta: { description: 'Character count of the full query sent as context.' },
      },
      success: {
        type: 'boolean',
        _meta: { description: 'Whether the LLM returned a fix successfully.' },
      },
      duration_ms: {
        type: 'long',
        _meta: { description: 'Milliseconds from trigger to result.' },
      },
      changed_line_count: {
        type: 'long',
        _meta: { optional: true, description: 'Number of lines in the generated fix on success.' },
      },
    },
  });

  analytics.registerEventType({
    eventType: ESQL_FIX_WITH_AI_REVIEWED,
    schema: {
      action: {
        type: 'keyword',
        _meta: { description: 'User decision on the AI fix. accept|reject' },
      },
      lines_changed: {
        type: 'long',
        _meta: { description: 'Number of lines in the generated fix.' },
      },
    },
  });
});
