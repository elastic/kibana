/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';

/** Lets a story say that its node is awaiting activity. Nothing waits unless a story says so. */
export const StoryAwaitingActivityContext = createContext(false);

/**
 * Stands in for the real hook in stories, which have no canvas machine to ask. Like the real hook,
 * a node that shows activity is not awaiting it.
 */
export const useIsAwaitingActivity = (
  _kind: string,
  _id: string,
  hasActivity: boolean
): boolean => {
  const isAwaiting = useContext(StoryAwaitingActivityContext);

  return isAwaiting && !hasActivity;
};
