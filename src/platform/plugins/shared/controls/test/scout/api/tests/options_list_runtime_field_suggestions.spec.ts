/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import { apiTest, testData } from '../fixtures';

const {
  ANIMALS_INDEX,
  ANIMAL_SOUND_DOC_COUNTS,
  ANIMALS_READER_ROLE,
  COMMON_HEADERS,
  DASHBOARD_DATA_ES_ARCHIVE,
  OPTIONS_LIST_FETCH_PATH,
  RUNTIME_FIELD,
} = testData;

interface Suggestion {
  value: string;
  docCount: number;
}

apiTest.describe(
  'Options list suggestions route (internal/controls/optionsList/fetch) - runtime fields',
  { tag: tags.deploymentAgnostic },
  () => {
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, esArchiver }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser(ANIMALS_READER_ROLE));
      await esArchiver.loadIfNeeded(DASHBOARD_DATA_ES_ARCHIVE);
    });

    apiTest('returns the suggestions of a runtime field', async ({ apiClient }) => {
      const response = await apiClient.post(OPTIONS_LIST_FETCH_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
        body: {
          kind: 'dsl',
          index: ANIMALS_INDEX,
          size: 10,
          ignoreValidations: true,
          // Other specs add documents to the animals-* indices while they run, so only the
          // documents of the archive are counted
          filters: [{ terms: { 'sound.keyword': Object.keys(ANIMAL_SOUND_DOC_COUNTS) } }],
          ...RUNTIME_FIELD,
        },
      });
      expect(response).toHaveStatusCode(200);

      const { suggestions } = response.body as { suggestions: Suggestion[] };
      // The first letters of the sounds: growl, grr and grrr (G), hiss (H), bark and bow ow ow (B),
      // ruff (R) and meow (M)
      expect(
        Object.fromEntries(suggestions.map(({ value, docCount }) => [value, docCount]))
      ).toStrictEqual({ G: 7, H: 5, B: 4, R: 4, M: 3 });
    });
  }
);
