/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSpaceNPRE } from '@kbn/cps-server-utils';
import type { SpaceId } from '@kbn/core-spaces-common';
import type { ElasticsearchClient, IClusterClient, KibanaRequest } from '@kbn/core/server';

// Routes CPS by the space the evaluation resolves in. A workflow step's fake request does not
// carry the caller's space, so an explicit id must win over `request.spaceId`.
export const asRoutedClient = (
  client: Pick<IClusterClient, 'asScoped'>,
  request: KibanaRequest,
  spaceId?: string
): ElasticsearchClient =>
  (spaceId === undefined
    ? client.asScoped(request, { projectRouting: 'space' })
    : client.asScoped(request, {
        projectRouting: 'expression',
        value: getSpaceNPRE(spaceId as SpaceId),
      })
  ).asCurrentUser;
