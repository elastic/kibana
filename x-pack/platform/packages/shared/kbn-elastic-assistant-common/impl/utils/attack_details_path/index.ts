/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const SECURITY_APP_PATH = '/app/security' as const;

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
 * Same as `buildAttackDetailPath`, prefixed with the space and the Security app path,
 * for links that are stored or shared outside the app (e.g. `kibana.alert.url`).
 */
export const getAttackDetailsUrl = ({
  attackId,
  index,
  spaceId,
  timestamp,
}: {
  attackId: string;
  index: string;
  spaceId: string;
  timestamp?: string | null;
}): string =>
  `/s/${spaceId}${SECURITY_APP_PATH}${buildAttackDetailPath({ attackId, index, timestamp })}`;
