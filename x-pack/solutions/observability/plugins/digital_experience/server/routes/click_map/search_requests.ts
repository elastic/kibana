/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { termQuery, termsQuery } from '@kbn/es-query';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import {
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_RAGE_CLICK,
  EVENT_USER_ACTION_CLICK,
  OTEL_TELEMETRY_LOGS_INDEX,
  REPLAY_CHUNK_COUNT,
  REPLAY_CHUNK_INDEX,
  REPLAY_INDEX,
  REPLAY_PACKED,
  REPLAY_SEGMENT_ID,
  REPLAY_SEQUENCE,
  attributeField,
  resourceAttributeField,
} from '../../../common/otel_data';
import {
  CLICK_BIN_PX,
  CLICK_MAP_MAX_BINS,
  CLICK_MAP_MAX_ELEMENTS,
  CLICK_MAP_MAX_PAGES,
  GROUP_BY_ATTRIBUTE_PREFIX,
  GROUP_BY_TAG_NAME,
  viewportBand,
  type ClickType,
} from '../../../common/click_map';
import {
  SOURCE_CSS_SELECTOR_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from '../../../common/otel_source_fields';
import {
  applicationDocuments,
  byEnvironment,
  inEnvironmentFilter,
  otelSearchDefaults,
} from '../../lib/otel/queries';
import type { ApplicationSearchParams } from '../application_tab_route';

const CLICK_PAGE_X_FIELD = attributeField('browser.page.x');
const CLICK_PAGE_Y_FIELD = attributeField('browser.page.y');
const CLICK_VIEWPORT_WIDTH_FIELD = attributeField('browser.viewport.width');
const BROWSER_TAG_NAME_FIELD = attributeField('browser.tag_name');
const ELEMENT_ATTRIBUTES_FIELD = attributeField('browser.element.attributes');
const MOBILE_FIELD = resourceAttributeField('browser.mobile');

/** The rrweb event types a backdrop needs: Meta (4) names the page, FullSnapshot (2) draws it. */
const RRWEB_FULL_SNAPSHOT = 2;
const RRWEB_META = 4;
const REPLAY_EVENT_TYPE_FIELD = attributeField('elastic.replay.event.type');

/** How many sessions of the page are checked for a recording to draw the map over. */
export const REPLAY_CANDIDATE_SESSIONS = 8;

/** The records read to find a page's frame in the candidate sessions. */
const REPLAY_RECORDS = 1000;

/** The clicks read to learn which element attributes exist. */
const ELEMENT_ATTRIBUTES_SAMPLE = 200;

const clickDocuments = termQuery(OTEL_EVENT_NAME, EVENT_USER_ACTION_CLICK);

const USER_ID_FIELD = attributeField('user.id');

/** The event a click type is made of: the click itself, or the frustration signal raised on it. */
const CLICK_TYPE_EVENTS: Record<ClickType, string> = {
  all: EVENT_USER_ACTION_CLICK,
  dead: EVENT_DEAD_CLICK,
  error: EVENT_ERROR_CLICK,
  rage: EVENT_RAGE_CLICK,
};

/** The field the elements are grouped by, from a `groupBy` the route has validated. */
export const groupByField = (groupBy: string): string => {
  if (groupBy === GROUP_BY_TAG_NAME) {
    return BROWSER_TAG_NAME_FIELD;
  }
  if (groupBy.startsWith(GROUP_BY_ATTRIBUTE_PREFIX)) {
    return attributeField(
      `browser.element.attributes.${groupBy.slice(GROUP_BY_ATTRIBUTE_PREFIX.length)}`
    );
  }
  return SOURCE_CSS_SELECTOR_FIELD;
};

/** The application's pages by clicks, and the environments. */
export const pagesSearch = ({ environment, ...application }: ApplicationSearchParams) => ({
  ...otelSearchDefaults(OTEL_TELEMETRY_LOGS_INDEX),
  query: { bool: { filter: [...applicationDocuments(application), ...clickDocuments] } },
  aggs: byEnvironment(environment, {
    pages: { terms: { field: SOURCE_URL_TEMPLATE_FIELD, size: CLICK_MAP_MAX_PAGES } },
  }),
});

/** The clicks of one page, split by phone and not, each with its busiest sessions. */
export const devicesSearch = ({
  environment,
  pagePath,
  ...application
}: ApplicationSearchParams & { pagePath: string }) => ({
  ...otelSearchDefaults(OTEL_TELEMETRY_LOGS_INDEX),
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        inEnvironmentFilter(environment),
        ...clickDocuments,
        ...termQuery(SOURCE_URL_TEMPLATE_FIELD, pagePath),
      ],
    },
  },
  aggs: {
    devices: {
      terms: { field: MOBILE_FIELD, size: 2 },
      aggs: {
        sessions: { terms: { field: SOURCE_SESSION_ID_FIELD, size: REPLAY_CANDIDATE_SESSIONS } },
      },
    },
  },
});

/**
 * The Meta and FullSnapshot records of the sessions, in recording order, to find the frame of a
 * page. A snapshot is chunked, so its records are the bulk of what is read.
 */
export const replayFramesSearch = (sessionIds: string[]) => ({
  index: REPLAY_INDEX,
  ignore_unavailable: true,
  allow_no_indices: true,
  size: REPLAY_RECORDS,
  track_total_hits: false,
  _source: false,
  fields: [
    'message',
    attributeField('session.id'),
    attributeField(REPLAY_SEGMENT_ID),
    attributeField(REPLAY_SEQUENCE),
    attributeField(REPLAY_CHUNK_INDEX),
    attributeField(REPLAY_CHUNK_COUNT),
    attributeField(REPLAY_PACKED),
  ],
  sort: [
    { '@timestamp': { order: 'asc' as const, unmapped_type: 'date' as const } },
    { [attributeField(REPLAY_SEGMENT_ID)]: { order: 'asc' as const, unmapped_type: 'keyword' as const } },
    { [attributeField(REPLAY_SEQUENCE)]: { order: 'asc' as const, unmapped_type: 'long' as const, missing: 0 } },
    { [attributeField(REPLAY_CHUNK_INDEX)]: { order: 'asc' as const, unmapped_type: 'long' as const, missing: 0 } },
  ],
  query: {
    bool: {
      filter: [
        ...termsQuery(attributeField('session.id'), sessionIds),
        ...termsQuery(REPLAY_EVENT_TYPE_FIELD, [RRWEB_META, RRWEB_FULL_SNAPSHOT]),
      ],
    },
  },
});

/**
 * The clicks on one page counted per cell, and the elements clicked, with their frustration, of
 * the phones or of the other devices only, and, where the click says it, of a viewport as wide as
 * the backdrop is.
 */
export const clickMapSearch = ({
  environment,
  pagePath,
  mobile,
  snapshotWidth,
  clickType,
  groupBy,
  ...application
}: ApplicationSearchParams & {
  pagePath: string;
  mobile: boolean;
  clickType: ClickType;
  /** `css_selector`, `tag_name` or `attribute:<name>`. */
  groupBy: string;
  /** The width of the backdrop; every width counts without one. */
  snapshotWidth?: number;
}) => ({
  ...otelSearchDefaults(OTEL_TELEMETRY_LOGS_INDEX),
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        inEnvironmentFilter(environment),
        ...termQuery(SOURCE_URL_TEMPLATE_FIELD, pagePath),
        ...termQuery(OTEL_EVENT_NAME, CLICK_TYPE_EVENTS[clickType]),
        { term: { [MOBILE_FIELD]: mobile } },
        ...(snapshotWidth
          ? [
              {
                bool: {
                  // A click that does not carry its viewport width is kept: the device class
                  // is what separates the layouts then.
                  should: [
                    { bool: { must_not: { exists: { field: CLICK_VIEWPORT_WIDTH_FIELD } } } },
                    { range: { [CLICK_VIEWPORT_WIDTH_FIELD]: viewportBand(snapshotWidth) } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ]
          : []),
      ],
    },
  },
  aggs: {
    clicks: {
      filter: { match_all: {} },
      aggs: {
        // Approximate for a very busy page: the first `CLICK_MAP_MAX_BINS` cells in grid order.
        cells: {
          composite: {
            size: CLICK_MAP_MAX_BINS,
            sources: [
              { x: { histogram: { field: CLICK_PAGE_X_FIELD, interval: CLICK_BIN_PX } } },
              { y: { histogram: { field: CLICK_PAGE_Y_FIELD, interval: CLICK_BIN_PX } } },
            ],
          },
        },
      },
    },
    elements: {
      terms: {
        field: groupByField(groupBy),
        size: CLICK_MAP_MAX_ELEMENTS,
      },
      aggs: {
        users: { cardinality: { field: USER_ID_FIELD } },
        sessions: { cardinality: { field: SOURCE_SESSION_ID_FIELD } },
      },
    },
    users: { cardinality: { field: USER_ID_FIELD } },
    sessions: { cardinality: { field: SOURCE_SESSION_ID_FIELD } },
  },
});

/** A sample of the attributes of the clicked elements of one page, to list what it can be grouped by. */
export const elementAttributesSearch = ({
  environment,
  pagePath,
  ...application
}: ApplicationSearchParams & { pagePath: string }) => ({
  ...otelSearchDefaults(OTEL_TELEMETRY_LOGS_INDEX),
  size: ELEMENT_ATTRIBUTES_SAMPLE,
  _source: false,
  fields: [ELEMENT_ATTRIBUTES_FIELD],
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        inEnvironmentFilter(environment),
        ...clickDocuments,
        ...termQuery(SOURCE_URL_TEMPLATE_FIELD, pagePath),
        { exists: { field: ELEMENT_ATTRIBUTES_FIELD } },
      ],
    },
  },
});
