/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { extractTextContent } from '@kbn/agent-builder-genai-utils/langchain';
import { createBrowserToolAdapter } from './browser_tool_adapter';

it('renders only the browser call payload while preserving the execution marker in the artifact', async () => {
  const tool = createBrowserToolAdapter({
    browserTool: { id: 'open', description: 'Open a panel', schema: { type: 'object' } },
  });
  const message = await tool.invoke({
    type: 'tool_call' as const,
    id: 'call-1',
    name: tool.name,
    args: {},
  });
  const data = JSON.parse(extractTextContent(message));
  expect(data).toMatchObject({ executeOnClient: true, callId: expect.any(String) });
  expect(message.artifact.results).toEqual([expect.objectContaining({ type: 'other', data })]);
});
