/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createToken } from '@kbn/core-di';
import type { IDependencyMap } from '../../../common/dependency_map';

/**
 * The service dependency map of the scope's space. Bound per account scope, because it reads the
 * space's sources and logs as the account; its cache is a singleton that outlives the scope.
 */
export const DependencyMap = createToken<IDependencyMap>('nightshiftDetection.DependencyMap');
