/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Type } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import { MAX_KI_CONTENT_LENGTH } from '@kbn/context-engine-common';
import {
  DEFAULT_AI_INDEX_QUERY_LIMIT,
  DEFAULT_FEEDBACK_ANALYSIS_INTERVAL,
  DEFAULT_FEEDBACK_ANALYSIS_SIGNAL_TIME_RANGE_FROM,
  DEFAULT_KI_GROUP_PREVIEW_SIZE,
  DEFAULT_KI_GROUPS,
  DEFAULT_KI_PAGE_SIZE,
  MAX_AI_INDEX_AUTOMATION_LENGTH,
  MAX_AI_INDEX_AUTOMATIONS,
  MAX_AI_INDEX_DESCRIPTION_LENGTH,
  MAX_AI_INDEX_DEST_VALUE_LENGTH,
  MAX_AI_INDEX_FEEDBACK_AGENT_ID_LENGTH,
  MAX_AI_INDEX_ID_LENGTH,
  MAX_AI_INDEX_LIST_WINDOW,
  MAX_AI_INDEX_LIST_SEARCH_LENGTH,
  MAX_AI_INDEX_QUERY_LENGTH,
  MAX_AI_INDEX_QUERY_LIMIT,
  MAX_AI_INDEX_QUERY_PARAM_KEY_LENGTH,
  MAX_AI_INDEX_QUERY_PARAM_VALUE_LENGTH,
  MAX_AI_INDEX_QUERY_PARAMS,
  MAX_AI_INDEX_SOURCE_VALUE_LENGTH,
  MAX_AI_INDEX_SOURCES,
  MAX_AI_INDEX_TRACES,
  MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS,
  MAX_AI_INDEX_TRACE_VALUE_LENGTH,
  MAX_AI_INDEX_USER_ID_LENGTH,
  MAX_AI_INDICES,
  MAX_FEEDBACK_ANALYSIS_INTERVAL_LENGTH,
  MAX_FEEDBACK_ANALYSIS_SIGNAL_FILTER_LENGTH,
  MAX_FEEDBACK_ANALYSIS_TIME_RANGE_FROM_LENGTH,
  MAX_INDEX_NAME_BYTES,
  MAX_KI_EXCLUDE_TYPES,
  MAX_KI_GROUP_PREVIEW_SIZE,
  MAX_KI_GROUPS,
  MAX_KI_PAGE_SIZE,
  MAX_KI_SEARCH_QUERY_LENGTH,
  MAX_KI_TYPE_COUNTS,
  MAX_KI_TYPE_COUNTS_PATTERNS,
  MAX_KI_TYPE_FILTER_LENGTH,
  MIN_FEEDBACK_ANALYSIS_INTERVAL_MINUTES,
} from '../../../common/constants';
import type { ImprovementAction } from '../../../common/http_api/improvement_actions';
import { IMPROVEMENT_ACTIONS } from '../../../common/http_api/improvement_actions';
import { KI_STATUSES, type KiStatus } from '../../../common/ki_lifecycle_status';
import { DEFAULT_KI_LIST_SORT, KI_LIST_SORTS, type KiListSort } from '../../../common/ki_list_sort';
import {
  KI_LIFECYCLE_STATUSES,
  MAX_KI_ID_LENGTH,
  type KiLifecycleStatus,
} from '../../../common/step_types/ki';
import {
  validateDate,
  validateAiIndexId,
  validateAiIndexQueryLimit,
  validateFeedbackAnalysisInterval,
  validateRelativeSignalWindow,
  validateSignalWindowCoversInterval,
} from '../../../common/validation';
import { validateSignalFilter } from '../../ai_indices/signal_filter';
const aiIndexIdSchema = schema.string({
  minLength: 1,
  maxLength: MAX_AI_INDEX_ID_LENGTH,
  validate: validateAiIndexId,
  meta: { description: 'The unique identifier of the AI Index.' },
});

export const aiIndexIdParamsSchema = schema.object({
  aiIndexId: aiIndexIdSchema,
});

const userIdFilterSchema = schema.maybe(
  schema.string({
    minLength: 1,
    maxLength: MAX_AI_INDEX_USER_ID_LENGTH,
    meta: {
      description:
        'When set, limits reads to documents with this `user_id` and documents with no `user_id`. When omitted, no user filter is applied.',
    },
  })
);

export const describeAiIndexQuerySchema = schema.object({
  user_id: userIdFilterSchema,
});

const signalTimeRangeSchema = schema.oneOf(
  [
    schema.object({
      type: schema.literal('relative'),
      from: schema.string({
        maxLength: MAX_FEEDBACK_ANALYSIS_TIME_RANGE_FROM_LENGTH,
        validate: validateRelativeSignalWindow,
        meta: { description: 'Date math relative to now, for example `now-30d`.' },
      }),
    }),
    schema.object({
      type: schema.literal('absolute'),
      from: schema.string({
        maxLength: MAX_FEEDBACK_ANALYSIS_TIME_RANGE_FROM_LENGTH,
        validate: validateDate,
        meta: { description: 'ISO 8601 date to analyze signals since.' },
      }),
    }),
  ],
  {
    defaultValue: {
      type: 'relative' as const,
      from: DEFAULT_FEEDBACK_ANALYSIS_SIGNAL_TIME_RANGE_FROM,
    },
    meta: { description: 'Which signals the analysis reads. A read filter only.' },
  }
);

// `oneOf` needs a tuple type, but `map()` returns a plain array.
const improvementActionSchema = schema.oneOf(
  IMPROVEMENT_ACTIONS.map((action) => schema.literal(action)) as [Type<ImprovementAction>],
  {
    meta: {
      description:
        'Add, edit, or remove a Knowledge Indicator (`*_ki`), a workflow automation (`*_workflow`), or a source (`*_source`).',
    },
  }
);

export const feedbackAnalysisSchema = schema.object(
  {
    enabled: schema.boolean({
      meta: {
        description:
          'Desired state of the recurring analysis. The scheduler stays authoritative for whether it is actually running.',
      },
    }),
    agent_id: schema.maybe(
      schema.string({
        maxLength: MAX_AI_INDEX_FEEDBACK_AGENT_ID_LENGTH,
        meta: {
          description: 'Agent Builder agent ID that runs this index’s feedback-loop analysis.',
        },
      })
    ),
    schedule: schema.object(
      {
        interval: schema.string({
          maxLength: MAX_FEEDBACK_ANALYSIS_INTERVAL_LENGTH,
          validate: validateFeedbackAnalysisInterval,
          meta: {
            description: `How often to analyze, for example \`1h\` or \`24h\`. At least ${MIN_FEEDBACK_ANALYSIS_INTERVAL_MINUTES} minutes.`,
          },
        }),
      },
      {
        defaultValue: { interval: DEFAULT_FEEDBACK_ANALYSIS_INTERVAL },
        meta: { description: 'When the analysis runs.' },
      }
    ),
    signal_time_range: signalTimeRangeSchema,
    signal_filter: schema.maybe(
      schema.string({
        maxLength: MAX_FEEDBACK_ANALYSIS_SIGNAL_FILTER_LENGTH,
        validate: validateSignalFilter,
        meta: {
          description:
            'KQL narrowing which signals this index analyzes, for example `tags: query_error`.',
        },
      })
    ),
    allowed_actions: schema.arrayOf(improvementActionSchema, {
      defaultValue: [...IMPROVEMENT_ACTIONS],
      maxSize: IMPROVEMENT_ACTIONS.length,
      meta: {
        description: 'Improvement actions the analysis may propose. An empty list is observe-only.',
      },
    }),
  },
  {
    validate: ({ schedule, signal_time_range: signalTimeRange }) =>
      validateSignalWindowCoversInterval(schedule.interval, signalTimeRange),
    meta: {
      description:
        'The recurring feedback analysis, which reads agent signals and proposes improvement actions for the AI Index.',
    },
  }
);

export const kiIdParamsSchema = schema.object({
  aiIndexId: aiIndexIdSchema,
  kiId: schema.string({
    minLength: 1,
    maxLength: MAX_KI_ID_LENGTH,
    meta: { description: 'The document ID of the Knowledge Indicator.' },
  }),
});

const aiIndexTraceSchema = schema.oneOf([
  schema.object({
    type: schema.literal('elastic_agent'),
    value: schema.string({
      minLength: 1,
      maxLength: MAX_AI_INDEX_TRACE_VALUE_LENGTH,
      meta: { description: 'The Agent Builder agent ID.' },
    }),
  }),
  schema.object({
    type: schema.literal('index'),
    value: schema.string({
      minLength: 1,
      maxLength: MAX_AI_INDEX_TRACE_VALUE_LENGTH,
      validate: (value) => {
        if (value.split(',').length > MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS) {
          return `value must contain at most ${MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS} comma-separated expressions`;
        }
      },
      meta: { description: 'An index or data stream name or pattern to read traces from.' },
    }),
  }),
  schema.object({
    type: schema.literal('esql'),
    value: schema.string({
      minLength: 1,
      maxLength: MAX_AI_INDEX_TRACE_VALUE_LENGTH,
      meta: { description: 'An ES|QL query to select traces.' },
    }),
  }),
]);

const aiIndexDestSchema = schema.object(
  {
    type: schema.oneOf([schema.literal('data_stream'), schema.literal('index')], {
      meta: {
        description:
          'The type of the backing store. `data_stream` for a data stream, or `index` for an index.',
      },
    }),
    value: schema.string({
      minLength: 1,
      maxLength: MAX_AI_INDEX_DEST_VALUE_LENGTH,
      meta: {
        description:
          'The data stream or index (e.g. `ai-index-ds-foo`, `ai-index-idx-foo`) the AI Index is attached to. Must name a single data stream or index (no wildcards or comma-separated lists), match `type`, and start with `ai-index-ds-` (for `data_stream`) or `ai-index-idx-` (for `index`). The rest of the value must be a valid AI Index ID. System indices are not allowed.',
      },
    }),
  },
  { meta: { description: 'The data stream or index that backs the AI Index.' } }
);

const aiIndexAutomationSchema = schema.object({
  type: schema.literal('workflow'),
  value: schema.string({
    minLength: 1,
    maxLength: MAX_AI_INDEX_AUTOMATION_LENGTH,
    meta: { description: 'The workflow ID.' },
  }),
});

const aiIndexSourceSchema = schema.oneOf([
  schema.object({
    type: schema.literal('esql'),
    value: schema.string({
      minLength: 1,
      maxLength: MAX_AI_INDEX_SOURCE_VALUE_LENGTH,
      meta: {
        description: 'The source value; an ES|QL query when `type` is `esql`. Must be valid ES|QL.',
      },
    }),
  }),
  schema.object({
    type: schema.literal('connector'),
    value: schema.string({
      minLength: 1,
      maxLength: MAX_AI_INDEX_SOURCE_VALUE_LENGTH,
      meta: { description: 'The source value; a connector ID when `type` is `connector`.' },
    }),
  }),
]);

const aiIndexPropertiesSchema = {
  description: schema.maybe(
    schema.string({
      maxLength: MAX_AI_INDEX_DESCRIPTION_LENGTH,
      meta: { description: 'Human-readable description of the AI Index.' },
    })
  ),
  feedback_analysis: schema.maybe(feedbackAnalysisSchema),
  dest: aiIndexDestSchema,
  automations: schema.arrayOf(aiIndexAutomationSchema, {
    maxSize: MAX_AI_INDEX_AUTOMATIONS,
    defaultValue: [],
    meta: {
      description:
        'Automations associated with the AI Index. Defaults to an empty array when omitted.',
    },
  }),
  sources: schema.arrayOf(aiIndexSourceSchema, {
    maxSize: MAX_AI_INDEX_SOURCES,
    defaultValue: [],
    meta: {
      description:
        'Additional sources that provide context for the AI Index. Defaults to an empty array when omitted.',
    },
  }),
  traces: schema.arrayOf(aiIndexTraceSchema, {
    maxSize: MAX_AI_INDEX_TRACES,
    defaultValue: [],
    meta: {
      description:
        'Trace sources linked to this AI Index. A write replaces the whole array. Defaults to an empty array when omitted.',
    },
  }),
};

export const createAiIndexBodySchema = schema.object({
  id: aiIndexIdSchema,
  ...aiIndexPropertiesSchema,
});
export const putAiIndexBodySchema = schema.object(aiIndexPropertiesSchema);

const kiLifecycleStatusQuerySchema = schema.oneOf(
  KI_LIFECYCLE_STATUSES.map((status) => schema.literal(status)) as [Type<KiLifecycleStatus>],
  {
    meta: {
      description: 'Knowledge Indicator governance.lifecycle.status value.',
    },
  }
);

const kiLifecycleStatusesQuerySchema = schema.oneOf(
  [
    kiLifecycleStatusQuerySchema,
    schema.arrayOf(kiLifecycleStatusQuerySchema, {
      maxSize: KI_LIFECYCLE_STATUSES.length,
    }),
  ],
  {
    meta: {
      description:
        'When set, filter by governance.lifecycle.status (unset counts as active). When omitted, deleted KIs are excluded.',
    },
  }
);

const kiListStatusQuerySchema = schema.oneOf(
  KI_STATUSES.map((status) => schema.literal(status)) as [Type<KiStatus>],
  {
    meta: {
      description:
        'Knowledge Indicator status: a stored governance.lifecycle.status value, or `expired` for active KIs past expires_at.',
    },
  }
);

const kiListStatusesQuerySchema = schema.oneOf(
  [
    kiListStatusQuerySchema,
    schema.arrayOf(kiListStatusQuerySchema, {
      maxSize: KI_STATUSES.length,
    }),
  ],
  {
    meta: {
      description:
        'When set, filter by KI status. `expired` matches KIs past expires_at that are not deleted or failed, and `active` excludes them. When omitted, deleted KIs are excluded.',
    },
  }
);

const validateInteger = (value: number): string | undefined =>
  Number.isInteger(value) ? undefined : 'must be an integer';

const kiTypeQuerySchema = (description: string) =>
  schema.string({
    minLength: 1,
    maxLength: MAX_KI_TYPE_FILTER_LENGTH,
    meta: { description },
  });

const kiExcludeTypesQuerySchema = (description: string) =>
  schema.oneOf(
    [
      kiTypeQuerySchema('A Knowledge Indicator type.'),
      schema.arrayOf(kiTypeQuerySchema('A Knowledge Indicator type.'), {
        maxSize: MAX_KI_EXCLUDE_TYPES,
      }),
    ],
    { meta: { description } }
  );

const kiGroupTypesQuerySchema = schema.oneOf(
  [
    kiTypeQuerySchema('A Knowledge Indicator type.'),
    schema.arrayOf(kiTypeQuerySchema('A Knowledge Indicator type.'), { maxSize: MAX_KI_GROUPS }),
  ],
  {
    meta: {
      description:
        'When set, exactly these types are the groups (types without a match are left out) and `max_groups` is ignored. `total_other` counts all other KIs.',
    },
  }
);

const kiListSortQuerySchema = schema.oneOf(
  KI_LIST_SORTS.map((value) => schema.literal(value)) as [Type<KiListSort>],
  {
    defaultValue: DEFAULT_KI_LIST_SORT,
    meta: {
      description:
        'Sort order. `updated` is newest first, `title` is A to Z (case-insensitive, KIs without a title last). When `query` is set, results rank by best match first and `sort` only breaks ties.',
    },
  }
);

const kiSearchQuerySchema = schema.maybe(
  schema.string({
    minLength: 1,
    maxLength: MAX_KI_SEARCH_QUERY_LENGTH,
    meta: { description: 'When set, fuzzy full-text search over KI title and description.' },
  })
);

export const listKisQuerySchema = schema.object({
  size: schema.number({
    min: 0,
    max: MAX_KI_PAGE_SIZE,
    defaultValue: DEFAULT_KI_PAGE_SIZE,
    validate: validateInteger,
  }),
  type: schema.maybe(kiTypeQuerySchema('When set, return only KIs of this type.')),
  exclude_types: schema.maybe(
    kiExcludeTypesQuerySchema(
      'When set, leave out KIs of these types. KIs without a type are kept. `total` follows this filter, `summary` does not.'
    )
  ),
  status: schema.maybe(kiListStatusesQuerySchema),
  sort: kiListSortQuerySchema,
  query: kiSearchQuerySchema,
});

const kiTypeCountResponseSchema = schema.object({
  type: schema.string({
    minLength: 1,
    maxLength: MAX_KI_TYPE_FILTER_LENGTH,
    meta: { description: 'A Knowledge Indicator type.' },
  }),
  count: schema.number({
    meta: { description: 'How many Knowledge Indicators have this type.' },
  }),
});

export const listKiTypeCountsQuerySchema = schema.object({
  types: schema.maybe(
    schema.oneOf(
      [
        kiTypeQuerySchema('A Knowledge Indicator type or pattern.'),
        schema.arrayOf(kiTypeQuerySchema('A Knowledge Indicator type or pattern.'), {
          maxSize: MAX_KI_TYPE_COUNTS_PATTERNS,
        }),
      ],
      {
        meta: {
          description:
            'When set, count only the types that match one of these. `*` matches any characters, so `entity.*` matches every type that starts with `entity.`. Without it, all types are counted.',
        },
      }
    )
  ),
});

export const listKiTypeCountsResponseSchema = () =>
  schema.object({
    types: schema.arrayOf(kiTypeCountResponseSchema, {
      maxSize: MAX_KI_TYPE_COUNTS,
      meta: {
        description: 'Matching types, `count` descending, then `type` ascending.',
      },
    }),
    truncated: schema.boolean({
      meta: {
        description: `Whether more distinct types exist than the ${MAX_KI_TYPE_COUNTS} returned.`,
      },
    }),
  });

export const listKiGroupsQuerySchema = schema.object({
  max_groups: schema.number({
    min: 1,
    max: MAX_KI_GROUPS,
    defaultValue: DEFAULT_KI_GROUPS,
    validate: validateInteger,
    meta: { description: 'The most type groups to return, biggest first.' },
  }),
  types: schema.maybe(kiGroupTypesQuerySchema),
  exclude_types: schema.maybe(
    kiExcludeTypesQuerySchema(
      'When set, KIs of these types are left out before grouping: `total`, the groups and `total_other` cover only the other KIs. KIs without a type are kept.'
    )
  ),
  preview_size: schema.number({
    min: 1,
    max: MAX_KI_GROUP_PREVIEW_SIZE,
    defaultValue: DEFAULT_KI_GROUP_PREVIEW_SIZE,
    validate: validateInteger,
    meta: { description: 'The number of KIs returned in each group.' },
  }),
  status: schema.maybe(kiListStatusesQuerySchema),
  sort: kiListSortQuerySchema,
  query: kiSearchQuerySchema,
});

export const getKiQuerySchema = schema.object({
  index: schema.string({
    minLength: 1,
    maxLength: MAX_INDEX_NAME_BYTES,
    meta: { description: 'The Elasticsearch index that stores the Knowledge Indicator.' },
  }),
  lifecycle_status: schema.maybe(kiLifecycleStatusesQuerySchema),
});

export const updateKiQuerySchema = schema.object({
  index: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_INDEX_NAME_BYTES,
      meta: {
        description:
          'The backing Elasticsearch index for this Knowledge Indicator. Only needed when the AI index destination matches more than one physical index; omit it otherwise.',
      },
    })
  ),
});

export const updateKiBodySchema = schema.object({
  ki: schema.object({
    content: schema.string({
      maxLength: MAX_KI_CONTENT_LENGTH,
      meta: { description: 'The content for the Knowledge Indicator.' },
    }),
  }),
});

export const queryAiIndicesBodySchema = schema.object({
  query: schema.string({
    minLength: 1,
    maxLength: MAX_AI_INDEX_QUERY_LENGTH,
    meta: {
      description:
        'The ES|QL query to run. Its FROM decides which Elasticsearch indices are read (normally `ai-index-*`); the server adds the space filter and a row limit.',
    },
  }),
  params: schema.maybe(
    schema.recordOf(
      schema.string({ minLength: 1, maxLength: MAX_AI_INDEX_QUERY_PARAM_KEY_LENGTH }),
      schema.oneOf([
        schema.string({ maxLength: MAX_AI_INDEX_QUERY_PARAM_VALUE_LENGTH }),
        schema.number(),
        schema.boolean(),
      ]),
      {
        validate: (params) =>
          Object.keys(params).length > MAX_AI_INDEX_QUERY_PARAMS
            ? `must not have more than ${MAX_AI_INDEX_QUERY_PARAMS} entries`
            : undefined,
        meta: { description: 'Values for `?name` placeholders in the query.' },
      }
    )
  ),
  limit: schema.maybe(
    schema.number({
      min: 1,
      max: MAX_AI_INDEX_QUERY_LIMIT,
      validate: validateAiIndexQueryLimit,
      meta: {
        description: `Maximum rows to return. Defaults to ${DEFAULT_AI_INDEX_QUERY_LIMIT}; a trailing \`LIMIT\` in the query is capped to this value.`,
      },
    })
  ),
  user_id: userIdFilterSchema,
});

export const deleteAiIndexQuerySchema = schema.object({
  delete_knowledge_indicators: schema.boolean({
    defaultValue: false,
    meta: {
      description:
        'When true, also delete the backing data stream/index, which removes its Knowledge Indicators. Skipped when another AI Index still uses the same dest. Defaults to false.',
    },
  }),
  delete_automations: schema.boolean({
    defaultValue: false,
    meta: {
      description: 'When true, also delete the attached workflow automations. Defaults to false.',
    },
  }),
});

const aiIndexDestResponseSchema = () =>
  schema.object(
    {
      type: schema.oneOf([schema.literal('data_stream'), schema.literal('index')], {
        meta: { description: 'The type of the backing store.' },
      }),
      value: schema.string({
        meta: { description: 'The data stream or index the AI Index is attached to.' },
      }),
    },
    { meta: { description: 'The data stream or index that backs the AI Index.' } }
  );

const aiIndexAutomationResponseSchema = () =>
  schema.object({
    type: schema.literal('workflow'),
    value: schema.string({ meta: { description: 'The workflow ID.' } }),
  });

const aiIndexSourceResponseSchema = () =>
  schema.object({
    type: schema.oneOf([schema.literal('esql'), schema.literal('connector')], {
      meta: { description: '`esql` for an ES|QL query, or `connector` for a data connector.' },
    }),
    value: schema.string({
      meta: { description: 'An ES|QL query for `esql`, or a connector ID for `connector`.' },
    }),
  });

const feedbackAnalysisResponseSchema = () =>
  schema.object(
    {
      enabled: schema.boolean({
        meta: { description: 'Whether the recurring feedback analysis is desired to run.' },
      }),
      agent_id: schema.maybe(
        schema.string({ meta: { description: 'Agent Builder agent ID that runs the analysis.' } })
      ),
      schedule: schema.maybe(
        schema.object(
          {
            interval: schema.string({
              meta: { description: 'How often to analyze, for example `1h`.' },
            }),
          },
          { meta: { description: 'When the analysis runs.' } }
        )
      ),
      signal_time_range: schema.maybe(
        schema.oneOf([
          schema.object({
            type: schema.literal('relative'),
            from: schema.string({
              meta: { description: 'Date math relative to now, for example `now-30d`.' },
            }),
          }),
          schema.object({
            type: schema.literal('absolute'),
            from: schema.string({
              meta: { description: 'ISO 8601 date to analyze signals since.' },
            }),
          }),
        ])
      ),
      signal_filter: schema.maybe(
        schema.string({ meta: { description: 'KQL narrowing which signals the analysis reads.' } })
      ),
      allowed_actions: schema.maybe(
        // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
        schema.arrayOf(improvementActionSchema, {
          meta: { description: 'Improvement actions the analysis may propose.' },
        })
      ),
    },
    {
      meta: {
        description:
          'The recurring feedback analysis, which reads agent signals and proposes improvement actions for the AI Index.',
      },
    }
  );

const aiIndexTraceWithQueryResponseSchema = () =>
  schema.object({
    type: schema.oneOf(
      [schema.literal('elastic_agent'), schema.literal('index'), schema.literal('esql')],
      {
        meta: {
          description:
            '`elastic_agent` for an Agent Builder agent, `index` for an index or data stream name or pattern, or `esql` for an ES|QL query.',
        },
      }
    ),
    value: schema.string({ meta: { description: 'The trace source value.' } }),
    query: schema.string({
      meta: { description: 'The ES|QL query derived from this trace source at read time.' },
    }),
  });

export const aiIndexHttpItemResponseSchema = () =>
  schema.object({
    id: schema.string({ meta: { description: 'The unique identifier of the AI Index.' } }),
    managed: schema.boolean({
      meta: {
        description: 'Whether the AI Index is managed by a plugin and therefore immutable.',
      },
    }),
    date_created: schema.string({
      meta: { description: 'ISO 8601 timestamp of when the AI Index was created.' },
    }),
    date_modified: schema.string({
      meta: { description: 'ISO 8601 timestamp of when the AI Index was last modified.' },
    }),
    description: schema.maybe(
      schema.string({ meta: { description: 'Human-readable description of the AI Index.' } })
    ),
    dest: aiIndexDestResponseSchema(),
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    automations: schema.arrayOf(aiIndexAutomationResponseSchema(), {
      meta: { description: 'Automations associated with the AI Index.' },
    }),
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    sources: schema.arrayOf(aiIndexSourceResponseSchema(), {
      meta: { description: 'Additional sources that provide context for the AI Index.' },
    }),
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    traces: schema.arrayOf(aiIndexTraceWithQueryResponseSchema(), {
      meta: {
        description: 'Trace sources linked to this AI Index, each with its derived ES|QL query.',
      },
    }),
    feedback_analysis: schema.maybe(feedbackAnalysisResponseSchema()),
  });

const saveWarningsResponseSchema = () =>
  schema.maybe(
    schema.arrayOf(
      schema.object({
        source: aiIndexSourceResponseSchema(),
        message: schema.string({
          meta: { description: 'What did not happen for the source, and why.' },
        }),
      }),
      {
        maxSize: MAX_AI_INDEX_SOURCES,
        meta: {
          description:
            'Things the save was meant to do beyond storing the AI Index that did not happen, such as installing the index metadata automation of an ES|QL source. The AI Index was saved either way. Missing when nothing went wrong.',
        },
      }
    )
  );

export const createAiIndexResponseSchema = () =>
  schema.object(
    {
      status: schema.literal('created'),
      warnings: saveWarningsResponseSchema(),
    },
    { meta: { description: 'Confirms that the AI Index was created.' } }
  );

export const updateAiIndexResponseSchema = () =>
  schema.object(
    {
      status: schema.literal('updated'),
      warnings: saveWarningsResponseSchema(),
    },
    { meta: { description: 'Confirms that the AI Index was updated.' } }
  );

export const listAiIndicesQuerySchema = schema.object(
  {
    page: schema.number({
      min: 1,
      max: MAX_AI_INDEX_LIST_WINDOW,
      defaultValue: 1,
      validate: validateInteger,
      meta: { description: 'The page of AI Indices to return, counting from 1.' },
    }),
    per_page: schema.number({
      min: 1,
      max: MAX_AI_INDICES,
      defaultValue: MAX_AI_INDICES,
      validate: validateInteger,
      meta: { description: 'How many AI Indices one page holds.' },
    }),
    search: schema.maybe(
      schema.string({
        minLength: 1,
        maxLength: MAX_AI_INDEX_LIST_SEARCH_LENGTH,
        meta: {
          description:
            'When set, return only the AI Indices whose id or destination contains this text, ignoring case, or whose description contains it as a phrase.',
        },
      })
    ),
  },
  {
    validate: ({ page, per_page: perPage }) =>
      page * perPage > MAX_AI_INDEX_LIST_WINDOW
        ? `[page]: cannot reach past AI Index ${MAX_AI_INDEX_LIST_WINDOW} at [per_page]: ${perPage}`
        : undefined,
  }
);

export const listAiIndexResponseSchema = () =>
  schema.object({
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    ai_indices: schema.arrayOf(aiIndexHttpItemResponseSchema(), {
      meta: { description: 'The AI Indices available to the caller in the current space.' },
    }),
    total: schema.number({
      meta: {
        description:
          'How many AI Indices in the current space match `search`, counted before the ones the caller cannot read are left out.',
      },
    }),
  });

export const queryAiIndicesResponseSchema = () =>
  schema.object({
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    columns: schema.arrayOf(
      schema.object(
        {
          name: schema.string({ meta: { description: 'Column name.' } }),
          type: schema.string({ meta: { description: 'Column ES|QL type.' } }),
        },
        { unknowns: 'allow' }
      ),
      { meta: { description: 'Column metadata for the returned rows.' } }
    ),
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    values: schema.arrayOf(schema.arrayOf(schema.any()), {
      meta: {
        description:
          'Row values, aligned positionally with `columns`, as Elasticsearch returns them. A multi-valued field is an array; `_source` and `flattened` columns are objects.',
      },
    }),
  });

export const describeAiIndexResponseSchema = () =>
  schema.object({
    response: schema.string({
      meta: { description: 'Free-form text context block describing the AI Index for an agent.' },
    }),
  });

export const deleteAiIndexResponseSchema = () =>
  schema.object({
    acknowledged: schema.boolean({
      meta: { description: 'Whether the AI Index entry was deleted.' },
    }),
    // codeql[js/kibana/unbounded-array-in-schema] Response schema: validates server output, not request input
    errors: schema.arrayOf(schema.string(), {
      meta: { description: 'Best-effort cleanup errors after the entry was deleted, if any.' },
    }),
  });

export const updateKiResponseSchema = () =>
  schema.object({
    id: schema.string({
      meta: { description: 'The document ID of the updated Knowledge Indicator.' },
    }),
    status: schema.oneOf([schema.literal('updated'), schema.literal('noop')], {
      meta: { description: 'Whether the update changed the document or was a no-op.' },
    }),
  });

export const deleteKiResponseSchema = () =>
  schema.object({
    id: schema.string({
      meta: {
        description:
          'The document ID of the deleted Knowledge Indicator. The document is retained and can be restored.',
      },
    }),
  });

export const restoreKiResponseSchema = () =>
  schema.object({
    id: schema.string({
      meta: { description: 'The document ID of the restored Knowledge Indicator.' },
    }),
  });

export const errorResponseSchema = () =>
  schema.object(
    {
      statusCode: schema.maybe(schema.number({ meta: { description: 'The HTTP status code.' } })),
      error: schema.maybe(schema.string({ meta: { description: 'The HTTP status text.' } })),
      message: schema.string({ meta: { description: 'A human-readable error message.' } }),
    },
    { meta: { description: 'Generic error response.' } }
  );
