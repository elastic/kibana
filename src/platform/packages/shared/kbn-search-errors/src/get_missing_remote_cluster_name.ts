/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';

// Elasticsearch only names the cluster in the text of the reason, for example
// "no such remote cluster: [remote_cluster]". It stops at the first cluster it can't find, so the
// reason never names more than one.
const NO_SUCH_REMOTE_CLUSTER_PATTERN = /^no such remote cluster: \[(.+)\]$/;

/** Returns the remote cluster a "no_such_remote_cluster_exception" names, or undefined for any other error. */
export const getMissingRemoteClusterName = (err: IEsError): string | undefined => {
  const { type, reason } = err.attributes?.error ?? {};
  if (type !== 'no_such_remote_cluster_exception' || !reason) return undefined;

  return reason.match(NO_SUCH_REMOTE_CLUSTER_PATTERN)?.[1];
};
