/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type React from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { RenderingService } from '@kbn/core-rendering-browser';

export interface MountReactRootOptions {
  /**
   * Use React 18 `createRoot` (default `true`). Pass `false` to fall back to
   * legacy `ReactDOM.render` (e.g. behind a per-app rollback flag).
   */
  concurrent?: boolean;
}

/**
 * Mounts a React node into an element wrapped with Kibana's rendering context and returns an unmount callback.
 */
export function mountReactRoot(
  element: HTMLElement,
  node: React.ReactNode,
  rendering: Pick<RenderingService, 'addContext'>,
  options?: MountReactRootOptions
): () => void {
  if (options?.concurrent === false) {
    ReactDOM.render(rendering.addContext(node), element);
    return () => {
      ReactDOM.unmountComponentAtNode(element);
    };
  }

  const root = createRoot(element);
  root.render(rendering.addContext(node));
  return () => root.unmount();
}
