/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { schema } from '@kbn/config-schema';

import type { DocLinksServiceSetup, UiSettingsParams } from '@kbn/core/server';
import { METRIC_TYPE } from '@kbn/analytics';
import { Parser } from '@elastic/esql';
import {
  DEFAULT_COLUMNS_SETTING,
  DEFAULT_ESQL_QUERY_SETTING,
  ENABLE_SOLUTION_PROFILES_IN_CLASSIC_SETTING,
  SAMPLE_SIZE_SETTING,
  SAMPLE_ROWS_PER_PAGE_SETTING,
  SORT_DEFAULT_ORDER_SETTING,
  SEARCH_ON_PAGE_LOAD_SETTING,
  DOC_HIDE_TIME_COLUMN_SETTING,
  FIELDS_LIMIT_SETTING,
  CONTEXT_DEFAULT_SIZE_SETTING,
  CONTEXT_STEP_SETTING,
  CONTEXT_TIE_BREAKER_FIELDS_SETTING,
  MODIFY_COLUMNS_ON_SWITCH,
  MAX_DOC_FIELDS_DISPLAYED,
  SHOW_MULTIFIELDS,
  SHOW_FIELD_STATISTICS,
  ROW_HEIGHT_OPTION,
} from '@kbn/discover-utils';
import {
  MAX_DISCOVER_SESSION_COLUMNS,
  MAX_DISCOVER_SESSION_COLUMNS_SERVERLESS,
} from '@kbn/saved-search-plugin/common';
import { DEFAULT_ROWS_PER_PAGE, ROWS_PER_PAGE_OPTIONS } from '../common/constants';

export const getUiSettings: (
  docLinks: DocLinksServiceSetup,
  enableValidations: boolean // More strict validation used for serverless
) => Record<string, UiSettingsParams> = (
  docLinks: DocLinksServiceSetup,
  enableValidations: boolean
) => ({
  [DEFAULT_COLUMNS_SETTING]: {
    name: i18n.translate('discover.advancedSettings.defaultColumnsTitle', {
      defaultMessage: 'Default columns',
    }),
    value: [],
    description: i18n.translate('discover.advancedSettings.defaultColumnsText', {
      defaultMessage:
        'Columns displayed by default in the Discover app. If empty, a summary of the document will be displayed.',
    }),
    category: ['discover'],
    schema: enableValidations
      ? schema.arrayOf(schema.string(), { maxSize: MAX_DISCOVER_SESSION_COLUMNS_SERVERLESS })
      : schema.arrayOf(schema.string(), { maxSize: MAX_DISCOVER_SESSION_COLUMNS }),
  },
  [DEFAULT_ESQL_QUERY_SETTING]: {
    name: i18n.translate('discover.advancedSettings.defaultEsqlQueryTitle', {
      defaultMessage: 'Default ES|QL query',
    }),
    value: '',
    sensitive: true,
    description: i18n.translate('discover.advancedSettings.defaultEsqlQueryText', {
      defaultMessage:
        'The ES|QL query Discover starts with when opening in ES|QL mode. When set, it takes precedence over the query Discover would otherwise derive from your data sources. Leave empty to use the default behavior.',
    }),
    category: ['discover'],
    schema: schema.string({
      maxLength: 5000,
      validate: (value) => {
        const trimmedValue = value.trim();
        if (!trimmedValue) {
          return;
        }

        const errors = Parser.parseErrors(trimmedValue);
        if (errors.length > 0) {
          return i18n.translate('discover.advancedSettings.defaultEsqlQueryValidationError', {
            defaultMessage: 'Invalid ES|QL query: {error}',
            values: { error: errors[0].message },
          });
        }
      },
    }),
  },
  [MAX_DOC_FIELDS_DISPLAYED]: {
    name: i18n.translate('discover.advancedSettings.maxDocFieldsDisplayedTitle', {
      defaultMessage: 'Maximum document fields displayed',
    }),
    value: 200,
    description: i18n.translate('discover.advancedSettings.maxDocFieldsDisplayedText', {
      defaultMessage: 'Maximum number of fields rendered in the document summary',
    }),
    category: ['discover'],
    schema: schema.number(),
  },
  [SAMPLE_SIZE_SETTING]: {
    name: i18n.translate('discover.advancedSettings.sampleSizeTitle', {
      defaultMessage: 'Maximum rows per table',
    }),
    value: 500,
    description: i18n.translate('discover.advancedSettings.sampleSizeText', {
      defaultMessage: 'Sets the maximum number of rows for the entire document table.',
    }),
    category: ['discover'],
    schema: schema.number(),
  },
  [SAMPLE_ROWS_PER_PAGE_SETTING]: {
    name: i18n.translate('discover.advancedSettings.sampleRowsPerPageTitle', {
      defaultMessage: 'Rows per page',
    }),
    value: DEFAULT_ROWS_PER_PAGE,
    options: ROWS_PER_PAGE_OPTIONS,
    type: 'select',
    description: i18n.translate('discover.advancedSettings.sampleRowsPerPageText', {
      defaultMessage: 'Limits the number of rows per page in the document table.',
    }),
    category: ['discover'],
    schema: schema.number(),
  },
  [SORT_DEFAULT_ORDER_SETTING]: {
    name: i18n.translate('discover.advancedSettings.sortDefaultOrderTitle', {
      defaultMessage: 'Default sort direction',
    }),
    value: 'desc',
    options: ['desc', 'asc'],
    optionLabels: {
      desc: i18n.translate('discover.advancedSettings.sortOrderDesc', {
        defaultMessage: 'Descending',
      }),
      asc: i18n.translate('discover.advancedSettings.sortOrderAsc', {
        defaultMessage: 'Ascending',
      }),
    },
    type: 'select',
    description: i18n.translate('discover.advancedSettings.sortDefaultOrderText', {
      defaultMessage:
        'Controls the default sort direction for time based data views in the Discover app.',
    }),
    category: ['discover'],
    schema: schema.oneOf([schema.literal('desc'), schema.literal('asc')]),
  },
  [SEARCH_ON_PAGE_LOAD_SETTING]: {
    name: i18n.translate('discover.advancedSettings.searchOnPageLoadTitle', {
      defaultMessage: 'Search on page load',
    }),
    value: true,
    type: 'boolean',
    description: i18n.translate('discover.advancedSettings.searchOnPageLoadText', {
      defaultMessage:
        'Controls whether a search is executed when Discover first loads. This setting does not ' +
        'have an effect when loading a Discover session.',
    }),
    category: ['discover'],
    schema: schema.boolean(),
  },
  [ENABLE_SOLUTION_PROFILES_IN_CLASSIC_SETTING]: {
    name: i18n.translate('discover.advancedSettings.enableSolutionProfilesInClassicTitle', {
      defaultMessage: 'Contextual profiles in Classic navigation',
    }),
    value: true,
    type: 'boolean',
    description: i18n.translate('discover.advancedSettings.enableSolutionProfilesInClassicText', {
      defaultMessage:
        'When enabled, Discover adapts to Observability and Security data in Classic navigation by ' +
        'loading contextual profiles with tailored columns, cell renderers, and document views. ' +
        'Turn this off to always use the default Discover experience.',
    }),
    category: ['discover'],
    schema: schema.boolean(),
    requiresPageReload: true,
  },
  [DOC_HIDE_TIME_COLUMN_SETTING]: {
    name: i18n.translate('discover.advancedSettings.docTableHideTimeColumnTitle', {
      defaultMessage: "Hide 'Time' column",
    }),
    value: false,
    description: i18n.translate('discover.advancedSettings.docTableHideTimeColumnText', {
      defaultMessage:
        "Hide the 'Time' column in Discover and in all Discover session panels on Dashboards.",
    }),
    category: ['discover'],
    schema: schema.boolean(),
  },
  [FIELDS_LIMIT_SETTING]: {
    name: i18n.translate('discover.advancedSettings.fieldsPopularLimitTitle', {
      defaultMessage: 'Popular fields limit',
    }),
    value: 10,
    description: i18n.translate('discover.advancedSettings.fieldsPopularLimitText', {
      defaultMessage: 'The top N most popular fields to show',
    }),
    schema: schema.number(),
  },
  [CONTEXT_DEFAULT_SIZE_SETTING]: {
    name: i18n.translate('discover.advancedSettings.context.defaultSizeTitle', {
      defaultMessage: 'Context size',
    }),
    value: 5,
    description: i18n.translate('discover.advancedSettings.context.defaultSizeText', {
      defaultMessage: 'The number of surrounding entries to show in the context view',
    }),
    category: ['discover'],
    schema: schema.number(),
  },
  [CONTEXT_STEP_SETTING]: {
    name: i18n.translate('discover.advancedSettings.context.sizeStepTitle', {
      defaultMessage: 'Context size step',
    }),
    value: 5,
    description: i18n.translate('discover.advancedSettings.context.sizeStepText', {
      defaultMessage: 'The step size to increment or decrement the context size by',
    }),
    category: ['discover'],
    schema: schema.number(),
  },
  [CONTEXT_TIE_BREAKER_FIELDS_SETTING]: {
    name: i18n.translate('discover.advancedSettings.context.tieBreakerFieldsTitle', {
      defaultMessage: 'Tie breaker fields',
    }),
    value: ['_doc'],
    description: i18n.translate('discover.advancedSettings.context.tieBreakerFieldsText', {
      defaultMessage:
        'A comma-separated list of fields to use for tie-breaking between documents that have the same timestamp value. ' +
        'From this list the first field that is present and sortable in the current data view is used.',
    }),
    category: ['discover'],
    schema: schema.arrayOf(schema.string(), { maxSize: 20 }),
  },
  [MODIFY_COLUMNS_ON_SWITCH]: {
    name: i18n.translate('discover.advancedSettings.discover.modifyColumnsOnSwitchTitle', {
      defaultMessage: 'Modify columns when changing data views',
    }),
    value: true,
    description: i18n.translate('discover.advancedSettings.discover.modifyColumnsOnSwitchText', {
      defaultMessage: 'Remove columns that are not available in the new data view.',
    }),
    category: ['discover'],
    schema: schema.boolean(),
    metric: {
      type: METRIC_TYPE.CLICK,
      name: 'discover:modifyColumnsOnSwitchTitle',
    },
  },
  [SHOW_FIELD_STATISTICS]: {
    name: i18n.translate('discover.advancedSettings.discover.showFieldStatistics', {
      defaultMessage: 'Show field statistics',
    }),
    description: i18n.translate(
      'discover.advancedSettings.discover.showFieldStatisticsDescription',
      {
        defaultMessage: `Enable the {fieldStatisticsDocs} to show details such as the minimum and maximum values of a numeric field or a map of a geo field. This functionality is in beta and is subject to change.`,
        values: {
          fieldStatisticsDocs:
            `<a href=${docLinks.links.discover.fieldStatistics}
            target="_blank" rel="noopener">` +
            i18n.translate('discover.advancedSettings.discover.fieldStatisticsLinkText', {
              defaultMessage: 'Field statistics view',
            }) +
            '</a>',
        },
      }
    ),
    value: true,
    category: ['discover'],
    schema: schema.boolean(),
    metric: {
      type: METRIC_TYPE.CLICK,
      name: 'discover:showFieldStatistics',
    },
  },
  [SHOW_MULTIFIELDS]: {
    name: i18n.translate('discover.advancedSettings.discover.showMultifields', {
      defaultMessage: 'Show multi-fields',
    }),
    description: i18n.translate('discover.advancedSettings.discover.showMultifieldsDescription', {
      defaultMessage: `Controls whether {multiFields} display in the expanded document view. In most cases, multi-fields are the same as the original field. This option is only available when \`searchFieldsFromSource\` is off.`,
      values: {
        multiFields:
          `<a href=${docLinks.links.elasticsearch.mappingMultifields}
            target="_blank" rel="noopener">` +
          i18n.translate('discover.advancedSettings.discover.multiFieldsLinkText', {
            defaultMessage: 'multi-fields',
          }) +
          '</a>',
      },
    }),
    value: false,
    category: ['discover'],
    schema: schema.boolean(),
  },
  [ROW_HEIGHT_OPTION]: {
    name: i18n.translate('discover.advancedSettings.params.rowHeightTitle', {
      defaultMessage: 'Row height in the Document Explorer',
    }),
    value: 3,
    category: ['discover'],
    description: i18n.translate('discover.advancedSettings.params.rowHeightText', {
      defaultMessage:
        'The number of lines to allow in a row. A value of -1 automatically adjusts the row height to fit the contents. A value of 0 displays the content in a single line.',
    }),
    schema: schema.number({ min: -1 }),
  },
  'discover:labMode': {
    name: i18n.translate('discover.advancedSettings.labMode.title', {
      defaultMessage: '[Lab] Experience mode',
    }),
    value: 'off',
    type: 'select',
    options: ['off', 'entityCentric', 'latest', 'elasticOn', 'infraShortTerm', 'superShortTerm'],
    optionLabels: {
      off: i18n.translate('discover.advancedSettings.labMode.optionOff', {
        defaultMessage: 'Off',
      }),
      entityCentric: i18n.translate('discover.advancedSettings.labMode.optionEntityCentric', {
        defaultMessage: 'Entity-centric',
      }),
      latest: i18n.translate('discover.advancedSettings.labMode.optionLatest', {
        defaultMessage: 'Latest',
      }),
      elasticOn: i18n.translate('discover.advancedSettings.labMode.optionElasticOn', {
        defaultMessage: 'ElasticOn',
      }),
      infraShortTerm: i18n.translate('discover.advancedSettings.labMode.optionInfraShortTerm', {
        defaultMessage: 'Infra-short term',
      }),
      superShortTerm: i18n.translate('discover.advancedSettings.labMode.optionSuperShortTerm', {
        defaultMessage: 'Super short term - integrations content only',
      }),
    },
    category: ['discover'],
    description: i18n.translate('discover.advancedSettings.labMode.description', {
      defaultMessage:
        'Experimental: pick a single prototype experience (only one can be active at a time). "Entity-centric" renders a panel of fake entity-centric log entries in Discover — clicking a service name opens an entity detail flyout — and exposes the full Entities section in the Observability nav. "Latest" is currently an exact clone of "Entity-centric" that we iterate on separately. "ElasticOn" is currently an exact clone of "Latest" that we iterate on separately. "Infra-short term" adds no Discover customization; it renames the Entities section to "Infrastructure" and scopes it to All entities, Cloud, Databases and Kubernetes. "Super short term" surfaces integrations content only. Refresh the page after changing this setting.',
    }),
    schema: schema.oneOf([
      schema.literal('off'),
      schema.literal('entityCentric'),
      schema.literal('latest'),
      schema.literal('elasticOn'),
      schema.literal('infraShortTerm'),
      schema.literal('superShortTerm'),
    ]),
    requiresPageReload: true,
  },
  'observability:newInfraExperience': {
    name: i18n.translate('discover.advancedSettings.newInfraExperience.title', {
      defaultMessage: 'New infrastructure experience',
    }),
    value: true,
    type: 'boolean',
    category: ['observability'],
    description: i18n.translate('discover.advancedSettings.newInfraExperience.description', {
      defaultMessage:
        'When enabled, the Infrastructure inventory uses the new experience with hexagon health maps, resource flyouts, and saved views. Turn off to revert to the classic Infrastructure inventory.',
    }),
    schema: schema.boolean(),
    requiresPageReload: false,
  },
});
