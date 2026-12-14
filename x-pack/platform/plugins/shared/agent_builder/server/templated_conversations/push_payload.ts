/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TemplatedConversationConnectorType } from '@kbn/agent-builder-common';

export interface PushIncidentInput {
  connectorType: TemplatedConversationConnectorType;
  title: string;
  description: string | null;
  status: string | null;
  severity: string | null;
  externalId: string | null;
  /** Jira issue type. Ignored for the cases webhook. */
  issueType: string | null;
  comment: string | null;
  commentId: string;
}

const comment = (input: PushIncidentInput) =>
  input.comment ? [{ comment: input.comment, commentId: input.commentId }] : null;

/**
 * Builds the `pushToService` params for Jira or the cases webhook.
 * Fields a template does not have are already null and are sent as null.
 */
export const buildPushParams = (input: PushIncidentInput) => {
  if (input.connectorType === '.jira') {
    return {
      subAction: 'pushToService' as const,
      subActionParams: {
        incident: {
          summary: input.title,
          description: input.description,
          externalId: input.externalId,
          issueType: input.issueType,
          priority: input.severity,
          labels: null,
          parent: null,
          otherFields: null,
        },
        comments: comment(input),
      },
    };
  }

  return {
    subAction: 'pushToService' as const,
    subActionParams: {
      incident: {
        title: input.title,
        description: input.description,
        id: null,
        severity: input.severity,
        status: input.status,
        externalId: input.externalId,
        tags: null,
      },
      comments: comment(input),
    },
  };
};

/** First string metadata value, or null when the template has no such field. */
export const metadataString = (
  metadata: Record<string, unknown> | undefined,
  key: string
): string | null => {
  const value = metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
};
