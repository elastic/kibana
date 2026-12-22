/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import pMap from 'p-map';
import type { ESQLMessage } from '../../../commands/definitions/types';
import { createValidationTestSetup, type Setup } from '../__tests__/helpers';
import { runColumnExistenceValidationSuite } from '../__tests__/column_existence_suite';
import { runCommandsValidationSuite } from '../__tests__/commands_suite';
import { runFieldsAndVariablesValidationSuite } from '../__tests__/fields_and_variables_suite';
import { runFunctionsValidationSuite } from '../__tests__/functions_suite';
import { runInlineCastValidationSuite } from '../__tests__/inline_cast_suite';
import { runSourcesValidationSuite } from '../__tests__/sources_suite';
import { runSubqueriesValidationSuite } from '../__tests__/subqueries_suite';
import { runNamedSubqueriesValidationSuite } from '../__tests__/named_subqueries_suite';
import { runValidationCommandsLicenseSuite } from '../__tests__/commands_license_suite';
import { runValidationParamsSuite } from '../__tests__/params_suite';
import { setupEsqlEnv, type EsqlEnv } from './helpers';

const ES_QUERY_CONCURRENCY = 8;

describe('ES|QL validation integration suites', () => {
  let esqlEnv: EsqlEnv;
  const clientRejectedQueries = new Map<string, string[]>();

  const setup: Setup = createValidationTestSetup({
    // Verify positive cases against ES; afterValidate only queues queries rejected by the client.
    expectElasticsearchAccepts: async (query) => {
      const { error } = await esqlEnv.sendEsqlQuery(query);
      expect(error).toBeUndefined();
    },
    afterValidate: async ({ query, result, hasUnmodifiedDefaultCallbacks }) => {
      // Integration tests compare with real ES, while validateQuery still uses unit-test mocks.
      // This flag lets us skip ES checks when a unit test overrides those mocks.
      if (!hasUnmodifiedDefaultCallbacks) {
        return;
      }

      const clientHasError = result.errors.length > 0;
      if (!clientHasError) {
        return;
      }

      // Ignore syntax (parser) errors; only semantic client errors can be false positives vs ES.
      // TODO: remove the unused LET exclusion with the client fix. Elasticsearch (#167550) only warns
      // about an unused LET, while the client still reports an error.
      const semanticErrors = result.errors.filter(
        (error): error is ESQLMessage => 'text' in error && error.code !== 'namedSubqueryUnused'
      );
      if (semanticErrors.length === 0) {
        return;
      }

      const errorTexts = semanticErrors.map((error) => error.text);
      clientRejectedQueries.set(query, [
        ...new Set([...(clientRejectedQueries.get(query) ?? []), ...errorTexts]),
      ]);
    },
  });

  beforeAll(async () => {
    esqlEnv = await setupEsqlEnv();
    await esqlEnv.setupIndicesPolicies();
  });

  afterAll(async () => {
    try {
      await esqlEnv?.cleanup();
    } finally {
      await esqlEnv?.integrationEnv.stop();
    }
  });

  runColumnExistenceValidationSuite(setup);
  runCommandsValidationSuite(setup);
  runFieldsAndVariablesValidationSuite(setup);
  runSourcesValidationSuite(setup);
  runFunctionsValidationSuite(setup);
  runInlineCastValidationSuite(setup);
  runSubqueriesValidationSuite(setup);
  runNamedSubqueriesValidationSuite(setup);
  runValidationCommandsLicenseSuite(setup);
  runValidationParamsSuite(setup);

  it('when Elasticsearch accepts a query, the client validator does not report errors', async () => {
    const clientErrorsWhenEsAccepts = await pMap(
      Array.from(clientRejectedQueries.entries()),
      async ([query, errors]) => {
        const esqlResponse = await esqlEnv.sendEsqlQuery(query);

        if (esqlResponse.error) {
          return undefined;
        }

        return `Elasticsearch accepted the query but client validation reported errors: ${JSON.stringify(
          query
        )}; errors: ${JSON.stringify(errors)}`;
      },
      { concurrency: ES_QUERY_CONCURRENCY }
    );

    expect(clientErrorsWhenEsAccepts.filter(Boolean)).toEqual([]);
  });
});
