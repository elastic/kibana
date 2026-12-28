/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getAiIndexDetailPath,
  getAiIndexSourcesPath,
  getAiIndexKnowledgeDocumentsPath,
  getKnowledgeDocumentLocation,
  getAiIndexSettingsPath,
} from './paths';

describe('getAiIndexDetailPath', () => {
  it('builds the path without encoding the id', () => {
    expect(getAiIndexDetailPath('my-ai-index')).toBe('/ai_index/my-ai-index');
  });
});

describe('getAiIndexSourcesPath', () => {
  it('builds the sources tab path', () => {
    expect(getAiIndexSourcesPath('my-ai-index')).toBe('/ai_index/my-ai-index/sources');
  });
});

describe('getAiIndexKnowledgeDocumentsPath', () => {
  it('builds the knowledge documents tab path', () => {
    expect(getAiIndexKnowledgeDocumentsPath('my-ai-index')).toBe(
      '/ai_index/my-ai-index/knowledge_documents'
    );
  });
});

describe('getAiIndexSettingsPath', () => {
  it('builds the settings tab path', () => {
    expect(getAiIndexSettingsPath('my-ai-index')).toBe('/ai_index/my-ai-index/settings');
  });
});

describe('getKnowledgeDocumentLocation', () => {
  it('puts the document id in the doc query param of the tab path', () => {
    expect(getKnowledgeDocumentLocation('my-ai-index', 'a/b c')).toEqual({
      path: '/ai_index/my-ai-index/knowledge_documents',
      params: { doc: 'a/b c' },
    });
  });
});
