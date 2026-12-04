/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CasesClient } from '../../client';
import { validateRuleActionTemplate } from './validate_rule_action_template';

const templateSO = (templateVersion: number) => ({
  id: `so-${templateVersion}`,
  type: 'cases-templates',
  references: [],
  attributes: { templateId: 'tmpl-1', templateVersion },
});

describe('validateRuleActionTemplate', () => {
  const getTemplate = jest.fn();
  const casesClient = { templates: { getTemplate } } as unknown as CasesClient;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['no template is selected', null, '1'],
    ['the action has no version (legacy)', 'tmpl-1', null],
    ['the action follows the latest version', 'tmpl-1', 'latest'],
  ])('accepts without a lookup when %s', async (_, templateId, templateVersion) => {
    await expect(
      validateRuleActionTemplate({ casesClient, templateId, templateVersion })
    ).resolves.toBeUndefined();
    expect(getTemplate).not.toHaveBeenCalled();
  });

  it('accepts a pinned version that exists', async () => {
    getTemplate.mockImplementation(async (_id: string, version?: string) =>
      version === undefined ? templateSO(3) : templateSO(Number(version))
    );

    await expect(
      validateRuleActionTemplate({ casesClient, templateId: 'tmpl-1', templateVersion: '2' })
    ).resolves.toBeUndefined();
    expect(getTemplate).toHaveBeenCalledWith('tmpl-1', undefined, { includeDeleted: false });
    expect(getTemplate).toHaveBeenCalledWith('tmpl-1', '2', { includeDeleted: false });
  });

  it('rejects a pinned version the template does not have', async () => {
    getTemplate.mockImplementation(async (_id: string, version?: string) =>
      version === undefined ? templateSO(3) : undefined
    );

    await expect(
      validateRuleActionTemplate({ casesClient, templateId: 'tmpl-1', templateVersion: '7' })
    ).rejects.toThrow(
      'Template "tmpl-1" has no version 7. Use a version between 1 and 3, or "latest".'
    );
  });

  it('accepts a pinned version when the template itself no longer exists', async () => {
    getTemplate.mockResolvedValue(undefined);

    await expect(
      validateRuleActionTemplate({ casesClient, templateId: 'deleted', templateVersion: '2' })
    ).resolves.toBeUndefined();
    expect(getTemplate).toHaveBeenCalledTimes(1);
  });
});
