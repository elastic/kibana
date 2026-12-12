/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { CASE_ATTACHMENTS_URL, CASE_ATTACHMENT_DETAILS_URL } from '../../../../common/constants';
import { deleteAllCommentsRoute } from './delete_all_comments';
import { deleteCommentRoute } from './delete_comment';
import { findCommentsRoute } from './find_comments';
import { getAllAlertsAttachedToCaseRoute } from './get_alerts';
import { getCommentRoute } from './get_comment';
import { patchCommentRoute } from './patch_comment';
import { postCommentRoute } from './post_comment';

interface OpenApiSpec {
  paths: Record<string, Record<string, { deprecated?: boolean }>>;
}

const routes = (
  [
    [postCommentRoute, 'POST', CASE_ATTACHMENTS_URL],
    [patchCommentRoute, 'PUT', CASE_ATTACHMENT_DETAILS_URL],
    [findCommentsRoute, 'GET', CASE_ATTACHMENTS_URL],
    [getCommentRoute, 'GET', CASE_ATTACHMENT_DETAILS_URL],
    [deleteCommentRoute, 'DELETE', CASE_ATTACHMENT_DETAILS_URL],
    [deleteAllCommentsRoute, 'DELETE', CASE_ATTACHMENTS_URL],
    [getAllAlertsAttachedToCaseRoute, 'GET', CASE_ATTACHMENTS_URL],
  ] as const
).map(
  ([route, newApiMethod, newApiPath]) =>
    [`${route.method.toUpperCase()} ${route.path}`, route, newApiMethod, newApiPath] as const
);

const toDocsPath = (routePath: string): string =>
  routePath.replace('{case_id}', '{caseId}').replace('{comment_id}', '{commentId}');

describe('comments routes deprecation', () => {
  it.each(routes)(
    '%s is deprecated in favor of %s %s',
    (_, route, newApiMethod, newApiPath) => {
      expect(route.options).toEqual({ deprecated: true });
      expect(route.routerOptions?.deprecated).toEqual({
        documentationUrl: 'https://www.elastic.co/docs/api/doc/kibana/group/endpoint-cases',
        severity: 'warning',
        reason: { type: 'migrate', newApiMethod, newApiPath },
      });
    }
  );

  describe('OpenAPI spec', () => {
    const spec: OpenApiSpec = JSON.parse(
      readFileSync(resolve(__dirname, '../../../../docs/openapi/bundled-types.json'), 'utf8')
    );

    it.each(routes)('%s is marked deprecated', (_, route) => {
      expect(spec.paths[toDocsPath(route.path)]?.[route.method]?.deprecated).toBe(true);
    });
  });
});
