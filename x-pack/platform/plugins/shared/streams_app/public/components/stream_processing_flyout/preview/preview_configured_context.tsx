/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';

// Until the answer of the unit says otherwise the preview counts as configured, so a story, a
// test or a unit that is not stored yet shows the pane.
const PreviewConfiguredContext = createContext(true);

/** Gives the processing flyout what the unit GET said about `xpack.streams.preview.url`. */
export const PreviewConfiguredProvider = PreviewConfiguredContext.Provider;

/** Whether this Kibana has a preview service. The processing flyout hides the preview without one. */
export const useIsPreviewConfigured = (): boolean => useContext(PreviewConfiguredContext);
