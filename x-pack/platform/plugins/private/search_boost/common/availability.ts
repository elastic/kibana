/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KIBANA_VECTORDB_SOLUTION, type KibanaSolution } from '@kbn/projects-solutions-groups';

export const isSearchBoostAvailable = (projectType: KibanaSolution | undefined): boolean =>
  projectType === KIBANA_VECTORDB_SOLUTION;
