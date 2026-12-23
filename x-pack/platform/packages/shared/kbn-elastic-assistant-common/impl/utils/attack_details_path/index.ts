/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { addSpaceIdToPath } from '@kbn/core-spaces-common';

/**
 * The path the Security app is served at, relative to the space
 */
export const SECURITY_APP_PATH = '/app/security' as const;

/**
 * The Security app route that opens the Attacks page with the flyout of a single attack
 */
export const ATTACK_DETAILS_REDIRECT_PATH = '/attacks/redirect' as const;

/**
 * Builds the Security app route (relative to the app) that opens the details of an attack.
 * `index` is the index the attack document lives in.
 */
export const buildAttackDetailPath = ({
  attackId,
  index,
  timestamp,
}: {
  attackId: string;
  index: string;
  timestamp?: string | null;
}): string => {
  const timestampQuery = timestamp ? `&timestamp=${encodeURIComponent(timestamp)}` : '';
  return `${ATTACK_DETAILS_REDIRECT_PATH}/${encodeURIComponent(
    attackId
  )}?index=${encodeURIComponent(index)}${timestampQuery}`;
};

/**
 * Same as `buildAttackDetailPath`, prefixed with the Security app path and, for a non-default space,
 * the space, for links that are stored or shared outside the app (e.g. `kibana.alert.url`).
 *
 * Pass `publicBaseUrl` (`server.publicBaseUrl`, which includes `server.basePath`) to get an absolute
 * URL that resolves when opened from outside Kibana. Without it the result is a path that is
 * relative to the Kibana origin, prefixed with `serverBasePath` (`server.basePath`) when provided,
 * so it still resolves on a deployment that serves Kibana under a base path.
 */
export const getAttackDetailsUrl = ({
  attackId,
  index,
  publicBaseUrl,
  serverBasePath,
  spaceId,
  timestamp,
}: {
  attackId: string;
  index: string;
  publicBaseUrl?: string;
  /** `server.basePath`: only used when `publicBaseUrl` is not set, because `publicBaseUrl` already includes it */
  serverBasePath?: string;
  spaceId: string;
  timestamp?: string | null;
}): string =>
  addSpaceIdToPath(
    publicBaseUrl || serverBasePath,
    spaceId,
    `${SECURITY_APP_PATH}${buildAttackDetailPath({ attackId, index, timestamp })}`
  );
