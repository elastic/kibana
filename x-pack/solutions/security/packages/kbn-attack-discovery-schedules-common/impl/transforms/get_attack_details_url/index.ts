/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_APP_PATH } from '../../constants';

/**
 * Mirrors `ATTACK_DETAILS_REDIRECT_PATH` in the `security_solution` plugin, which
 * serves the route that opens the Attacks page with the attack flyout.
 */
const ATTACK_DETAILS_REDIRECT_PATH = '/attacks/redirect' as const;

/**
 * Returns the space-aware path of the Security route that opens the details of a single attack.
 * `index` is the index the attack document lives in: the route needs it to load the attack.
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
  timestamp?: string;
}): string => {
  const timestampQuery = timestamp ? `&timestamp=${encodeURIComponent(timestamp)}` : '';

  return `/s/${spaceId}${SECURITY_APP_PATH}${ATTACK_DETAILS_REDIRECT_PATH}/${encodeURIComponent(
    attackId
  )}?index=${encodeURIComponent(index)}${timestampQuery}`;
};
