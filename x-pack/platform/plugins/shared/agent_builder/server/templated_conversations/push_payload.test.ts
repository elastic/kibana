/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPushParams, metadataString } from './push_payload';

describe('buildPushParams', () => {
  const base = {
    title: 'Suspicious login',
    description: 'Summary text',
    status: 'open',
    severity: 'high',
    externalId: null,
    issueType: 'Task',
    comment: 'Added alert-1',
    commentId: 'push-1',
  };

  it('maps a cases webhook incident from title, status, and severity', () => {
    const params = buildPushParams({ ...base, connectorType: '.cases-webhook' });
    expect(params.subActionParams.incident).toEqual({
      title: 'Suspicious login',
      description: 'Summary text',
      id: null,
      severity: 'high',
      status: 'open',
      externalId: null,
      tags: null,
    });
    expect(params.subActionParams.comments).toEqual([
      { comment: 'Added alert-1', commentId: 'push-1' },
    ]);
  });

  it('maps a Jira incident and omits a comment when there is nothing new', () => {
    const params = buildPushParams({
      ...base,
      connectorType: '.jira',
      comment: null,
      status: null,
    });
    expect(params.subActionParams.incident).toMatchObject({
      summary: 'Suspicious login',
      issueType: 'Task',
      priority: 'high',
      description: 'Summary text',
    });
    expect(params.subActionParams.comments).toBeNull();
  });
});

describe('metadataString', () => {
  it('returns a string field and null for anything else', () => {
    expect(metadataString({ summary: 'done', severity: ['high'] }, 'summary')).toBe('done');
    expect(metadataString({ severity: ['high'] }, 'severity')).toBeNull();
    expect(metadataString(undefined, 'status')).toBeNull();
  });
});
