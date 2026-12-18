/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';
import { MAX_ZOOM, MIN_ZOOM } from '../../../common/constants';

export const zoomSchema = lazySchema(() => z.number().min(MIN_ZOOM).max(MAX_ZOOM));
