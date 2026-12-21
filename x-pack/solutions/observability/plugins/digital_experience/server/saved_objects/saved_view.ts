/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import { FILTERS_PARAM_MAX_LENGTH } from '../../common/filters_param';
import { translateKuery } from '../../common/kuery';
import { mobileFiltersParam } from '../../common/mobile/mobile_filters';
import { OVERVIEW_KUERY_MAX_LENGTH, OVERVIEW_PERCENTILES } from '../../common/overview_filters';
import { OVERVIEW_FILTERS_PARAM_MAX_LENGTH } from '../../common/overview_filters_param';
import {
  SAVED_VIEW_DESCRIPTION_MAX_LENGTH,
  SAVED_VIEW_NAME_MAX_LENGTH,
  SAVED_VIEW_RANGE_MAX_LENGTH,
  SAVED_VIEW_TYPE,
  hasValidViewScope,
  isMobileViewTab,
} from '../../common/saved_views';
import { decodeSessionView, SESSION_VIEW_MAX_LENGTH } from '../../common/session_view';
import { TAB_FACETS_MAX_LENGTH } from '../../common/tab_facets';

const OFFERED_PERCENTILES = OVERVIEW_PERCENTILES.map(String);

/**
 * The attributes of a view, bounded like the params of the routes they are applied through. The
 * filters and the query are kept as the URL holds them, and are checked again when they are used.
 */
const viewAttributesV1 = schema.object({
  name: schema.string({ minLength: 1, maxLength: SAVED_VIEW_NAME_MAX_LENGTH }),
  description: schema.maybe(schema.string({ maxLength: SAVED_VIEW_DESCRIPTION_MAX_LENGTH })),
  filters: schema.maybe(schema.string({ maxLength: OVERVIEW_FILTERS_PARAM_MAX_LENGTH })),
  kuery: schema.maybe(schema.string({ maxLength: OVERVIEW_KUERY_MAX_LENGTH })),
  percentile: schema.maybe(
    schema.string({
      validate: (value) =>
        OFFERED_PERCENTILES.includes(value)
          ? undefined
          : `The percentile is one of ${OFFERED_PERCENTILES.join(', ')}`,
    })
  ),
  rangeFrom: schema.maybe(schema.string({ maxLength: SAVED_VIEW_RANGE_MAX_LENGTH })),
  rangeTo: schema.maybe(schema.string({ maxLength: SAVED_VIEW_RANGE_MAX_LENGTH })),
});

const viewAttributesV2 = viewAttributesV1.extends(
  {
    tab: schema.maybe(
      schema.oneOf([
        schema.literal('errors'),
        schema.literal('network'),
        schema.literal('mobileOverview'),
        schema.literal('mobileCrashes'),
      ])
    ),
    mobileFilters: schema.maybe(
      schema.string({
        minLength: 1,
        maxLength: FILTERS_PARAM_MAX_LENGTH,
        validate: mobileFiltersParam.issue,
      })
    ),
    crashKind: schema.maybe(schema.literal('freezes')),
    errorFacets: schema.maybe(schema.string({ maxLength: TAB_FACETS_MAX_LENGTH })),
    networkFacets: schema.maybe(schema.string({ maxLength: TAB_FACETS_MAX_LENGTH })),
    sessions: schema.maybe(
      schema.string({
        maxLength: SESSION_VIEW_MAX_LENGTH,
        validate: (value) => (decodeSessionView(value) ? undefined : 'Invalid Sessions view'),
      })
    ),
  },
  {
    validate: (view) => {
      if (!hasValidViewScope(view)) {
        return 'Invalid filters for this view’s tab';
      }
      if (!isMobileViewTab(view.tab)) {
        return undefined;
      }
      const { kuery, rangeFrom, rangeTo } = view;
      if ((rangeFrom !== undefined || rangeTo !== undefined) && !(rangeFrom && rangeTo)) {
        return '`rangeFrom` and `rangeTo` come together';
      }
      if (kuery === '' || (kuery?.trim() && 'issue' in translateKuery(kuery))) {
        return 'Invalid mobile view query';
      }
      return undefined;
    },
  }
);

/**
 * Keeps the Sessions experience filter beside the Sessions view rather than in it: a v2 node, whose
 * view has no such filter, ignores the attribute and reads the rest of the view.
 */
const viewAttributesV3 = viewAttributesV2.extends({
  sessionsExperience: schema.maybe(
    schema.oneOf([
      schema.literal('good'),
      schema.literal('tolerating'),
      schema.literal('frustrated'),
    ])
  ),
});

/** Ignore unknown attributes on read, but reject invalid ones from generic saved object updates. */
export const savedViewAttributesSchema = viewAttributesV3.extends({}, { unknowns: 'ignore' });

/**
 * A named view shared with everyone who can read the space's views. Nothing is
 * searched or sorted on in Elasticsearch, as a space holds few views and the routes read them
 * whole, so no field is mapped.
 *
 * A view lives in one space, like a single-space type does, but as `multiple-isolated`: Kibana does
 * not let a shipped single-space type become shareable later, and this one can.
 */
export const savedViewSavedObjectType: SavedObjectsType = {
  name: SAVED_VIEW_TYPE,
  hidden: false,
  namespaceType: 'multiple-isolated',
  management: {
    displayName: 'Digital experience view',
    getTitle: (savedObject) => String(savedObject.attributes.name),
    icon: 'save',
    importableAndExportable: true,
  },
  mappings: {
    dynamic: false,
    properties: {},
  },
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        forwardCompatibility: viewAttributesV1.extends({}, { unknowns: 'ignore' }),
        create: viewAttributesV1,
      },
    },
    2: {
      changes: [],
      schemas: {
        forwardCompatibility: viewAttributesV2.extends({}, { unknowns: 'ignore' }),
        create: viewAttributesV2,
      },
    },
    3: {
      changes: [],
      schemas: {
        forwardCompatibility: savedViewAttributesSchema,
        create: viewAttributesV3,
      },
    },
  },
};
