/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { agentBuilderDefaultAiIndexId } from '@kbn/agent-builder-common';
import { resolveConfiguration } from './configuration';

describe('resolveConfiguration', () => {
  const request = httpServerMock.createKibanaRequest();
  const configuration = {
    tools: [],
    ai_indices: [agentBuilderDefaultAiIndexId, 'custom-index'],
  };

  it('passes assigned AI indices through and resolves the catalog', async () => {
    const resolved = await resolveConfiguration(configuration, {
      memoryToolsEnabled: true,
      request,
    });

    expect(resolved.aiIndices).toEqual([agentBuilderDefaultAiIndexId, 'custom-index']);
    expect(resolved.aiIndexCatalog?.map(({ id }) => id)).toEqual([
      agentBuilderDefaultAiIndexId,
      'custom-index',
    ]);
  });

  it('omits the catalog when the run offers no memory tools', async () => {
    const resolved = await resolveConfiguration(configuration, {
      memoryToolsEnabled: false,
      request,
    });

    expect(resolved.aiIndices).toEqual([agentBuilderDefaultAiIndexId, 'custom-index']);
    expect(resolved.aiIndexCatalog).toBeUndefined();
  });

  describe('capabilities.attachmentTools', () => {
    describe.each([true, false])('with memory tools enabled: %s', (memoryToolsEnabled) => {
      it.each([
        ['no capabilities', {}],
        ['empty capabilities', { capabilities: {} }],
        ['an empty attachment_tools key', { capabilities: { attachment_tools: {} } }],
        ['enabled: true', { capabilities: { attachment_tools: { enabled: true } } }],
      ])('is on for %s', async (_label, extra) => {
        const resolved = await resolveConfiguration(
          { ...configuration, ...extra },
          { memoryToolsEnabled, request }
        );

        expect(resolved.capabilities).toEqual({
          attachmentTools: true,
          apiTools: true,
          bashTool: true,
        });
      });

      it('is off only for enabled: false', async () => {
        const resolved = await resolveConfiguration(
          { ...configuration, capabilities: { attachment_tools: { enabled: false } } },
          { memoryToolsEnabled, request }
        );

        expect(resolved.capabilities).toEqual({
          attachmentTools: false,
          apiTools: true,
          bashTool: true,
        });
      });
    });
  });

  describe('capabilities.bashTool', () => {
    it.each([
      ['no capabilities', {}],
      ['empty capabilities', { capabilities: {} }],
      ['an empty bash_tool key', { capabilities: { bash_tool: {} } }],
      ['enabled: true', { capabilities: { bash_tool: { enabled: true } } }],
    ])('is on for %s', async (_label, extra) => {
      const resolved = await resolveConfiguration(
        { ...configuration, ...extra },
        { memoryToolsEnabled: false, request }
      );

      expect(resolved.capabilities.bashTool).toBe(true);
    });

    it('is off only for enabled: false, leaving the other capabilities on', async () => {
      const resolved = await resolveConfiguration(
        { ...configuration, capabilities: { bash_tool: { enabled: false } } },
        { memoryToolsEnabled: false, request }
      );

      expect(resolved.capabilities).toEqual({
        attachmentTools: true,
        apiTools: true,
        bashTool: false,
      });
    });
  });
});
