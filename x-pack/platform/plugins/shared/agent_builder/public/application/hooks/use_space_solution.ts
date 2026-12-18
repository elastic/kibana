/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SolutionView } from '@kbn/spaces-plugin/common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import { useActiveSpace } from './use_active_space';

/** Active space Solution View; `undefined` while loading, `classic` when unset. */
export const useSpaceSolution = (spaces?: SpacesPluginStart): SolutionView | undefined => {
  const { isLoading, space } = useActiveSpace(spaces);
  return isLoading ? undefined : (space?.solution ?? 'classic');
};
