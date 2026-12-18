/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  clearActiveEditorChat,
  getActiveEditorChat,
  setActiveEditorChat,
} from './active_editor_chat';

describe('active editor chat', () => {
  const openChat = jest.fn();
  afterEach(() => setActiveEditorChat(null));

  it('returns the opener only for the registered workflow', () => {
    setActiveEditorChat({ workflowId: 'wf-1', openChat });

    expect(getActiveEditorChat('wf-1')).toBe(openChat);
    expect(getActiveEditorChat('wf-2')).toBeUndefined();
    expect(getActiveEditorChat(undefined)).toBeUndefined();
  });

  it('ignores a clear from an editor that no longer owns the registration', () => {
    const newerOpenChat = jest.fn();
    setActiveEditorChat({ workflowId: 'wf-1', openChat });
    setActiveEditorChat({ workflowId: 'wf-1', openChat: newerOpenChat });

    clearActiveEditorChat(openChat);
    expect(getActiveEditorChat('wf-1')).toBe(newerOpenChat);

    clearActiveEditorChat(newerOpenChat);
    expect(getActiveEditorChat('wf-1')).toBeUndefined();
  });
});
