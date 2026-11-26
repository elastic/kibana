/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContainerModuleLoadOptions } from 'inversify';
import { OnSetup } from '@kbn/core-di';
import { CoreSetup } from '@kbn/core-di-server';
import { activityDataStream } from '../lib/activity/activity_data_stream';

/**
 * Registers the activity log's data stream. Core creates it lazily: its template and the stream
 * itself appear on the first write, through `initializeClient`.
 */
export function bindActivity({ bind }: ContainerModuleLoadOptions): void {
  bind(OnSetup).toResolvedValue(
    (dataStreams) => () => {
      dataStreams.registerDataStream(activityDataStream);
    },
    [CoreSetup('dataStreams')]
  );
}
