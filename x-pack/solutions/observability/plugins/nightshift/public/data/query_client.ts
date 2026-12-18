/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient } from '@kbn/react-query';

/**
 * The Nightshift app's query cache. Shared with code that runs outside the app's React tree but
 * changes what the app shows, such as the Retry the investigation flyout calls.
 */
export const nightshiftQueryClient = new QueryClient();
