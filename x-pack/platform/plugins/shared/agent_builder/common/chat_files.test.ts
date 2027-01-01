/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chatFileRoutePath, getChatFilePath } from './chat_files';

describe('getChatFilePath', () => {
  it('builds the path without a conversation', () => {
    expect(getChatFilePath({ fileId: 'file-abc' })).toBe(
      '/internal/agent_builder/chat_files/file-abc?elasticInternalOrigin=true'
    );
  });

  it('adds the conversation as a query parameter', () => {
    expect(getChatFilePath({ fileId: 'file-abc', conversationId: 'c1' })).toBe(
      '/internal/agent_builder/chat_files/file-abc?elasticInternalOrigin=true&conversation_id=c1'
    );
  });

  it('encodes the ids', () => {
    expect(getChatFilePath({ fileId: 'a/b', conversationId: 'c&d' })).toBe(
      '/internal/agent_builder/chat_files/a%2Fb?elasticInternalOrigin=true&conversation_id=c%26d'
    );
  });

  it('matches the route path', () => {
    expect(chatFileRoutePath).toBe('/internal/agent_builder/chat_files/{file_id}');
  });
});
