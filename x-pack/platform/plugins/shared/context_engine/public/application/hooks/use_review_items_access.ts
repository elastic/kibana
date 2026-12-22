/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  PROPOSALS_UI_CAPABILITY_DECIDE,
  PROPOSALS_UI_CAPABILITY_SHOW,
} from '@kbn/proposals-common';
import { useCanWriteContextEngine } from './use_can_write_context_engine';
import { useKibana } from './use_kibana';
import { useMemoryEnabled } from './use_memory_enabled';

interface ReviewItemsAccess {
  /** Memory is on and the user may see proposed actions, which review items are stored as. */
  canShow: boolean;
  canResolve: boolean;
}

/** What the current user may do with the review items of an AI index. */
export const useReviewItemsAccess = (): ReviewItemsAccess => {
  const {
    services: { application },
  } = useKibana();
  const isMemoryEnabled = useMemoryEnabled();
  const canWrite = useCanWriteContextEngine();
  const proposals = application?.capabilities.proposals;

  const canShow = isMemoryEnabled && proposals?.[PROPOSALS_UI_CAPABILITY_SHOW] === true;
  return {
    canShow,
    canResolve: canShow && canWrite && proposals?.[PROPOSALS_UI_CAPABILITY_DECIDE] === true,
  };
};
