/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import { text } from 'stream/consumers';
import { httpServerMock } from '@kbn/core/server/mocks';
import { getRulesSchemaMock } from '../../../../../../../common/api/detection_engine/model/rule_schema/rule_response_schema.mock';
import type { BulkActionTotals } from './bulk_actions_response';
import { buildBulkResponse, createBulkActionTotals } from './bulk_actions_response';

const buildRules = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => ({
    ...getRulesSchemaMock(),
    id: `${prefix}-${index}`,
    name: `Rule “${index}” 🔥`,
  }));

const readBody = async (response: ReturnType<typeof httpServerMock.createResponseFactory>) => {
  const [[options]] = [...response.ok.mock.calls, ...response.custom.mock.calls];
  const body = options?.body;
  expect(body).toBeInstanceOf(Readable);
  return JSON.parse(await text(body as Readable));
};

describe('buildBulkResponse', () => {
  let totals: BulkActionTotals;

  beforeEach(() => {
    totals = createBulkActionTotals();
  });

  it('streams every rule list', async () => {
    const response = httpServerMock.createResponseFactory();
    totals.results.updated.push(...buildRules(250, 'updated'));
    totals.results.created.push(...buildRules(1, 'created'));
    totals.results.deleted.push(...buildRules(101, 'deleted'));
    totals.results.skipped.push({
      id: 'skipped-0',
      name: 'Skipped',
      skip_reason: 'RULE_NOT_FOUND',
    });
    totals.succeeded = 352;

    buildBulkResponse(response, { totals });

    expect(await readBody(response)).toEqual({
      success: true,
      rules_count: 353,
      attributes: {
        results: totals.results,
        summary: { failed: 0, succeeded: 352, skipped: 1, total: 353 },
      },
    });
  });

  it('streams empty rule lists', async () => {
    const response = httpServerMock.createResponseFactory();

    buildBulkResponse(response, { totals });

    expect((await readBody(response)).attributes.results).toEqual({
      updated: [],
      created: [],
      deleted: [],
      skipped: [],
    });
  });

  it('streams the rules in the 500 response when some rules fail', async () => {
    const response = httpServerMock.createResponseFactory();
    totals.results.deleted.push(...buildRules(150, 'deleted'));
    totals.succeeded = 150;
    totals.errors.push({
      message: 'Error "deleting" rule',
      status: 500,
      rule: { id: 'failed-0', name: 'Failed' },
    });

    buildBulkResponse(response, { totals });

    expect(response.custom).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
    expect(await readBody(response)).toEqual({
      message: 'Bulk edit partially failed',
      status_code: 500,
      attributes: {
        errors: [
          {
            message: 'Error "deleting" rule',
            status_code: 500,
            rules: [{ id: 'failed-0', name: 'Failed' }],
          },
        ],
        results: totals.results,
        summary: { failed: 1, succeeded: 150, skipped: 0, total: 151 },
      },
    });
  });

  it('returns empty rule lists for dry runs', async () => {
    const response = httpServerMock.createResponseFactory();
    totals.results.updated.push(...buildRules(5, 'updated'));
    totals.succeeded = 5;

    buildBulkResponse(response, { totals, isDryRun: true });

    expect((await readBody(response)).attributes.results.updated).toEqual([]);
  });
});
