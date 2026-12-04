/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAllowedBuiltinSkill, isAllowedBuiltinTool } from '@kbn/agent-builder-server/allow_lists';
import { sloManagementSkill } from '.';

describe('SLO management skill', () => {
  it('is an allowed built-in skill', () => {
    expect(isAllowedBuiltinSkill(sloManagementSkill.id)).toBe(true);
  });

  it('only references allowed built-in tools', async () => {
    const toolIds = await sloManagementSkill.getRegistryTools?.();

    expect(toolIds).toHaveLength(5);
    toolIds?.forEach((toolId) => expect(isAllowedBuiltinTool(toolId)).toBe(true));
  });
});
