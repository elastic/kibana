/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import type { ArrayItem } from '../../shared_imports';

/** Whether a card's fields may read saved form values: only for a saved card still at its original path. */
export const useReadDefaultValueOnForm = ({ path, isNew }: ArrayItem): boolean => {
  const [initialPath] = useState(path);

  return !isNew && path === initialPath;
};
