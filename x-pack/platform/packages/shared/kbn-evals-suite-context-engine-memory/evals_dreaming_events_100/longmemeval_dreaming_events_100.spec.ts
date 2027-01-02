/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineDreamingEventsEval } from '../evals_shared/define_dreaming_events_eval';

defineDreamingEventsEval({ size: 100, maxTestMinutes: 270 });
