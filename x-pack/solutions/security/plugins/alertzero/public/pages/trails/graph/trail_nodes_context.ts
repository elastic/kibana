/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext } from 'react';
import type { TrailNode } from '@kbn/alertzero-common';

/** The nodes of the trail by id; a connector reads its neighbours here to build its label. */
export const TrailNodesContext = createContext<ReadonlyMap<string, TrailNode>>(new Map());
