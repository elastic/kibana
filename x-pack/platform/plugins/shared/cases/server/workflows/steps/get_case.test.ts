/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createCaseResponseFixture } from '../../../common/fixtures/create_case';
import { getCaseStepDefinition } from './get_case';
import { createStepHandlerContext } from './test_utils';
import type { CasesClient } from '../../client';

const createContext = (input: unknown) =>
  createStepHandlerContext({ input, stepType: 'cases.getCase' });

describe('getCaseStepDefinition', () => {
  it('creates expected step definition structure', () => {
    const getCasesClient = jest.fn();
    const definition = getCaseStepDefinition(getCasesClient);

    expect(definition.id).toBe('cases.getCase');
    expect(typeof definition.handler).toBe('function');
    expect(
      definition.inputSchema.safeParse({
        case_id: 'case-1',
        include_comments: true,
      }).success
    ).toBe(true);
  });

  it('preserves behavior: fetches with includeComments=true when include_comments is true (deprecated but not ignored)', async () => {
    const get = jest.fn().mockResolvedValue(createCaseResponseFixture);
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { get },
    } as unknown as CasesClient);
    const definition = getCaseStepDefinition(getCasesClient);

    const result = await definition.handler(
      createContext({
        case_id: 'case-1',
        include_comments: true,
      })
    );

    expect(get).toHaveBeenCalledWith({ id: 'case-1', includeComments: true });
    expect(result).toEqual({
      output: {
        case: createCaseResponseFixture,
      },
    });
  });

  it('keeps assignee identity fields in the step output', async () => {
    const assignees = [
      { uid: 'u_1', username: 'jdoe', full_name: 'Jane Doe', email: 'jdoe@example.com' },
      { uid: 'u_2', username: null, full_name: null, email: null },
    ];
    const get = jest.fn().mockResolvedValue({ ...createCaseResponseFixture, assignees });
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { get },
    } as unknown as CasesClient);
    const definition = getCaseStepDefinition(getCasesClient);

    const result = await definition.handler(createContext({ case_id: 'case-1' }));

    expect(result).toEqual({
      output: {
        case: { ...createCaseResponseFixture, assignees },
      },
    });
  });

  it('converts unified comments back to the legacy wire shape before returning', async () => {
    const unifiedCase = {
      ...createCaseResponseFixture,
      comments: [
        {
          id: 'comment-1',
          version: 'WzQ3LDFc',
          type: 'comment',
          data: { content: 'Investigating now' },
          owner: 'securitySolution',
          created_at: '2020-02-19T23:06:33.798Z',
          created_by: {
            full_name: 'Leslie Knope',
            username: 'lknope',
            email: 'leslie.knope@elastic.co',
          },
          pushed_at: null,
          pushed_by: null,
          updated_at: null,
          updated_by: null,
        },
      ],
    };
    const get = jest.fn().mockResolvedValue(unifiedCase);
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { get },
    } as unknown as CasesClient);
    const definition = getCaseStepDefinition(getCasesClient);

    const result = await definition.handler(
      createContext({
        case_id: 'case-1',
        include_comments: true,
      })
    );

    expect(result).toEqual({
      output: {
        case: {
          ...unifiedCase,
          comments: [
            {
              id: 'comment-1',
              version: 'WzQ3LDFc',
              type: 'user',
              comment: 'Investigating now',
              owner: 'securitySolution',
              created_at: '2020-02-19T23:06:33.798Z',
              created_by: {
                full_name: 'Leslie Knope',
                username: 'lknope',
                email: 'leslie.knope@elastic.co',
              },
              pushed_at: null,
              pushed_by: null,
              updated_at: null,
              updated_by: null,
            },
          ],
        },
      },
    });
  });

  it('fetches case with includeComments=false when include_comments is false', async () => {
    const get = jest.fn().mockResolvedValue(createCaseResponseFixture);
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { get },
    } as unknown as CasesClient);
    const definition = getCaseStepDefinition(getCasesClient);

    await definition.handler(
      createContext({
        case_id: 'case-1',
        include_comments: false,
      })
    );

    expect(get).toHaveBeenCalledWith({ id: 'case-1', includeComments: false });
  });

  it('still accepts include_comments in the input schema (no validation error)', () => {
    const getCasesClient = jest.fn();
    const definition = getCaseStepDefinition(getCasesClient);

    expect(
      definition.inputSchema.safeParse({
        case_id: 'case-1',
        include_comments: true,
      }).success
    ).toBe(true);
  });

  it('returns error when client.cases.get throws', async () => {
    const getError = new Error('get failed');
    const get = jest.fn().mockRejectedValue(getError);
    const getCasesClient = jest.fn().mockResolvedValue({
      cases: { get },
    } as unknown as CasesClient);
    const definition = getCaseStepDefinition(getCasesClient);

    const result = await definition.handler(
      createContext({
        case_id: 'case-1',
        include_comments: false,
      })
    );

    expect(result).toEqual({ error: getError });
  });
});
