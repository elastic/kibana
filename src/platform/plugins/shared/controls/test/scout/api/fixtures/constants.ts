/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRole } from '@kbn/scout';
import {
  ELASTIC_HTTP_VERSION_HEADER,
  X_ELASTIC_INTERNAL_ORIGIN_REQUEST,
} from '@kbn/core-http-common';

export const OPTIONS_LIST_FETCH_PATH = 'internal/controls/optionsList/fetch';

/** Holds the animals-* indices */
export const DASHBOARD_DATA_ES_ARCHIVE =
  'src/platform/test/functional/fixtures/es_archiver/dashboard/current/data';

export const ANIMALS_INDEX = 'animals-*';

/**
 * The route opts out of Kibana authorization and queries Elasticsearch as the current user,
 * so read access to the animals indices is enough.
 */
export const ANIMALS_READER_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: [ANIMALS_INDEX], privileges: ['read', 'view_index_metadata'] }],
  },
  kibana: [{ base: ['read'], feature: {}, spaces: ['*'] }],
};

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  [X_ELASTIC_INTERNAL_ORIGIN_REQUEST]: 'kibana',
  [ELASTIC_HTTP_VERSION_HEADER]: '1',
};

/** Number of documents with each `sound` in the animals-* indices. */
export const ANIMAL_SOUND_DOC_COUNTS: Readonly<Record<string, number>> = {
  hiss: 5,
  ruff: 4,
  bark: 3,
  grrr: 3,
  meow: 3,
  growl: 2,
  grr: 2,
  'bow ow ow': 1,
};

export const SOUND_FIELD = {
  fieldName: 'sound.keyword',
  fieldSpec: {
    name: 'sound.keyword',
    type: 'string',
    esTypes: ['keyword'],
    aggregatable: true,
    searchable: true,
  },
} as const;

/** `weightLbs` is a long field, so it only supports exact match searching. */
export const WEIGHT_FIELD = {
  fieldName: 'weightLbs',
  fieldSpec: {
    name: 'weightLbs',
    type: 'number',
    esTypes: ['long'],
    aggregatable: true,
    searchable: true,
  },
} as const;

const RUNTIME_FIELD_DEFINITION = {
  type: 'keyword',
  script: { source: "emit(doc['sound.keyword'].value.substring(0, 1).toUpperCase())" },
} as const;

/** A keyword runtime field of the data view: the upper-cased first letter of the sound. */
export const RUNTIME_FIELD = {
  fieldName: 'testRuntimeField',
  fieldSpec: {
    name: 'testRuntimeField',
    type: 'string',
    esTypes: ['keyword'],
    aggregatable: true,
    searchable: true,
    runtimeField: RUNTIME_FIELD_DEFINITION,
  },
  runtimeFieldMap: { testRuntimeField: RUNTIME_FIELD_DEFINITION },
} as const;
