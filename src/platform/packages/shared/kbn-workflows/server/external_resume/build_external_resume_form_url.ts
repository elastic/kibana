/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EXTERNAL_RESUME_FORM_APP_PATH, fillExternalResumePath } from '../../common/hitl';

/** Builds the URL of the external input form, which the workflow forms app renders. */
export function buildExternalResumeFormUrl({
  kibanaUrl,
  spaceId,
  executionId,
  stepId,
  token,
}: {
  kibanaUrl: string;
  spaceId: string;
  executionId: string;
  stepId: string;
  token: string;
}): string {
  const spacePrefix = spaceId === 'default' ? '' : `/s/${spaceId}`;
  const path = fillExternalResumePath(EXTERNAL_RESUME_FORM_APP_PATH, { executionId, stepId });
  const url = new URL(`${kibanaUrl}${spacePrefix}${path}`);
  url.searchParams.set('token', token);
  return url.toString();
}
