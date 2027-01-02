/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { isExternalUiamCredential, markExternalUiamCredential } from '@kbn/core-security-server';

// UIAM keys have no ES key document. Resolve the creator from the key without the task's cached profile.
export const getUiamKeyCreator = async (
  request: KibanaRequest,
  core: CoreStart
): Promise<string> => {
  const credential = kibanaRequestFactory({
    headers: { authorization: request.headers.authorization },
    spaceId: request.spaceId,
  });
  if (isExternalUiamCredential(request)) markExternalUiamCredential(credential);
  const uid = await core.userProfile.getCurrentProfileId({ request: credential });
  if (!uid) throw Boom.serverUnavailable('Could not resolve the initiator key creator.');
  return uid;
};
