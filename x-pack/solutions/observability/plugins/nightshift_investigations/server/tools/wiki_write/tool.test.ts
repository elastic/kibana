/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createWikiWriteTool, WIKI_WRITE_TOOL_ID } from './tool';

describe('createWikiWriteTool', () => {
  it('registers as platform.nightshift.wiki.write', () => {
    const tool = createWikiWriteTool({
      getWikiPageStore: () => undefined,
      isWikiEnabled: () => true,
    });
    expect(tool.id).toBe(WIKI_WRITE_TOOL_ID);
  });

  it('creates a page when none exists', async () => {
    const created = {
      id: 'wiki_service_checkout',
      title: 'checkout',
      entity_type: 'service',
      status: 'tentative',
    };
    const store = {
      pruneDuplicates: jest.fn(async () => 0),
      get: jest.fn(async () => undefined),
      create: jest.fn(async () => created),
      upsert: jest.fn(),
    };
    const tool = createWikiWriteTool({
      getWikiPageStore: () => store as never,
      isWikiEnabled: () => true,
    });
    const result = await tool.handler(
      {
        entity_type: 'service',
        slug: 'checkout',
        title: 'checkout',
        content: '## Overview\nCheckout service.',
        sources: ['github'],
        evidence: [{ source: 'github', label: 'CODEOWNERS', url: 'https://github.com/x' }],
      },
      { request: {} as never, runContext: { stack: [] } } as never
    );
    expect(store.create).toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      data: { change: 'created', id: 'wiki_service_checkout' },
    });
  });

  it('updates when the page already exists', async () => {
    const existing = {
      id: 'wiki_service_checkout',
      title: 'checkout',
      entity_type: 'service',
      status: 'tentative',
      version: '1:1',
    };
    const store = {
      pruneDuplicates: jest.fn(async () => 0),
      get: jest.fn(async () => existing),
      create: jest.fn(),
      upsert: jest.fn(async () => ({ ...existing, title: 'Checkout' })),
    };
    const tool = createWikiWriteTool({
      getWikiPageStore: () => store as never,
      isWikiEnabled: () => true,
    });
    const result = await tool.handler(
      {
        entity_type: 'service',
        slug: 'checkout',
        title: 'Checkout',
        content: '## Overview\nUpdated.',
        sources: ['rootly'],
      },
      { request: {} as never, runContext: { stack: [] } } as never
    );
    expect(store.upsert).toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      data: { change: 'updated' },
    });
  });

  it('errors when the wiki is off', async () => {
    const tool = createWikiWriteTool({
      getWikiPageStore: () => undefined,
      isWikiEnabled: () => false,
    });
    const result = await tool.handler(
      {
        entity_type: 'topic',
        slug: 'x',
        title: 'X',
        content: 'body',
      },
      { request: {} as never, runContext: { stack: [] } } as never
    );
    expect(result.results[0]).toMatchObject({ type: 'error' });
  });
});
