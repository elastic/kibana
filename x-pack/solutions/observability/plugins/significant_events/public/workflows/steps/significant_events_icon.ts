/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

/** The Significant Events icon, which every Significant Events step shows in the workflow editor. */
export const significantEventsIcon: React.ComponentType = React.lazy(() =>
  import('@elastic/eui/es/components/icon/assets/significant_events').then(({ icon }) => ({
    default: icon,
  }))
);
