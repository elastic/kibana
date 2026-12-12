/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createCaseResponseFixture } from '../../../common/fixtures/create_case';
import { CasesStepSingleCaseOutputSchema } from '../../../common/workflows/steps/shared';
import { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import { registerInternalAttachments } from '../../internal_attachments';
import { addAttachmentsStepDefinition } from './add_attachments';
import { createStepHandlerContext } from './test_utils';
import type { CasesClient } from '../../client';

const createContext = (input: unknown, config: Record<string, unknown> = {}) =>
  createStepHandlerContext({ input, config, stepType: 'cases.addAttachments' });

const buildRegistry = () => {
  const registry = new UnifiedAttachmentTypeRegistry();
  registerInternalAttachments(registry);
  return registry;
};

// A single comment attachment as an author would write it in YAML: `owner` is
// intentionally absent because the step injects it from the target case.
const input = {
  case_id: 'case-1',
  attachments: [{ type: 'comment', data: { content: 'Investigating now' } }],
};

describe('addAttachmentsStepDefinition', () => {
  it('returns undefined when no authorable attachment type is registered', () => {
    const getCasesClient = vi.fn();
    expect(
      addAttachmentsStepDefinition(new UnifiedAttachmentTypeRegistry(), getCasesClient)
    ).toBeUndefined();
  });

  it('creates the expected step definition structure', () => {
    const getCasesClient = vi.fn();
    const definition = addAttachmentsStepDefinition(buildRegistry(), getCasesClient)!;

    expect(definition.id).toBe('cases.addAttachments');
    expect(typeof definition.handler).toBe('function');
    expect(definition.inputSchema.safeParse(input).success).toBe(true);
  });

  it('injects owner from the target case into every attachment on bulkCreateAndGetCase', async () => {
    const get = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const bulkCreateAndGetCase = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const getCasesClient = vi.fn().mockResolvedValue({
      cases: { get },
      attachments: { bulkCreateAndGetCase },
    } as unknown as CasesClient);
    const definition = addAttachmentsStepDefinition(buildRegistry(), getCasesClient)!;

    await definition.handler(createContext(input));

    expect(get).toHaveBeenCalledWith({ id: 'case-1', includeComments: false });
    expect(bulkCreateAndGetCase).toHaveBeenCalledWith({
      caseId: 'case-1',
      attachments: [
        {
          type: 'comment',
          data: { content: 'Investigating now' },
          owner: createCaseResponseFixture.owner,
        },
      ],
    });
  });

  it('overwrites an owner that sneaks into the YAML input with the case owner', async () => {
    const get = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const bulkCreateAndGetCase = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const getCasesClient = vi.fn().mockResolvedValue({
      cases: { get },
      attachments: { bulkCreateAndGetCase },
    } as unknown as CasesClient);
    const definition = addAttachmentsStepDefinition(buildRegistry(), getCasesClient)!;

    await definition.handler(
      createContext({
        case_id: 'case-1',
        attachments: [{ type: 'comment', data: { content: 'x' }, owner: 'spoofed-owner' }],
      })
    );

    const [{ attachments }] = bulkCreateAndGetCase.mock.calls[0];
    expect(attachments[0].owner).toBe(createCaseResponseFixture.owner);
    expect(attachments[0].owner).not.toBe('spoofed-owner');
  });

  it('returns an output the single-case output schema accepts', async () => {
    const get = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const bulkCreateAndGetCase = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const getCasesClient = vi.fn().mockResolvedValue({
      cases: { get },
      attachments: { bulkCreateAndGetCase },
    } as unknown as CasesClient);
    const definition = addAttachmentsStepDefinition(buildRegistry(), getCasesClient)!;

    const result = await definition.handler(createContext(input));

    expect(
      CasesStepSingleCaseOutputSchema.safeParse((result as { output: unknown }).output).success
    ).toBe(true);
  });

  it('returns the error when bulkCreateAndGetCase throws', async () => {
    const bulkCreateAndGetCaseError = new Error('bulk create failed');
    const get = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const bulkCreateAndGetCase = vi.fn().mockRejectedValue(bulkCreateAndGetCaseError);
    const getCasesClient = vi.fn().mockResolvedValue({
      cases: { get },
      attachments: { bulkCreateAndGetCase },
    } as unknown as CasesClient);
    const definition = addAttachmentsStepDefinition(buildRegistry(), getCasesClient)!;

    const result = await definition.handler(createContext(input));

    expect(result).toEqual({ error: bulkCreateAndGetCaseError });
  });

  it('pushes the case when push-case is enabled', async () => {
    const get = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const bulkCreateAndGetCase = vi.fn().mockResolvedValue(createCaseResponseFixture);
    const push = vi.fn().mockResolvedValue(undefined);
    const getCasesClient = vi.fn().mockResolvedValue({
      cases: { get, push },
      attachments: { bulkCreateAndGetCase },
    } as unknown as CasesClient);
    const definition = addAttachmentsStepDefinition(buildRegistry(), getCasesClient)!;

    await definition.handler(createContext(input, { 'push-case': true }));

    expect(push).toHaveBeenCalledWith({
      caseId: createCaseResponseFixture.id,
      connectorId: createCaseResponseFixture.connector.id,
      pushType: 'automatic',
    });
  });
});
