/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext } from 'react';

/** Ids of the origin nodes of the trail; a card draws the origin ring exactly when its id is in it. */
export const TrailOriginContext = createContext<ReadonlySet<string>>(new Set());
