/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MountPoint } from '@kbn/core-mount-utils-browser';
import type { RenderingService } from '@kbn/core-rendering-browser';
import type { KibanaRenderContextProviderProps } from '@kbn/react-kibana-context-render';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import React from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import { mountReactRoot } from './mount_react_root';

/**
 * @deprecated Pass RenderingService as the second parameter to toMountPoint instead
 */
type ToMountPointParamsDeprecated = Pick<
  KibanaRenderContextProviderProps,
  'analytics' | 'i18n' | 'theme' | 'userProfile'
>;

export type ToMountPointParams = ToMountPointParamsDeprecated | RenderingService;

export interface ToMountPointOptions {
  /**
   * Opt into React 18 `createRoot`. Defaults to `false` to preserve legacy
   * behavior for existing callers until their apps migrate.
   */
  concurrent?: boolean;
}

function isParamsUsingPreferred(params?: ToMountPointParams): params is RenderingService {
  return (
    typeof params !== 'undefined' && typeof (params as RenderingService).addContext !== 'undefined'
  );
}

/**
 * MountPoint converter for react nodes.
 *
 * @param node React node to get a mount point for
 * @param params services needed for rendering fully-featured React nodes in Kibana
 * @param options mount configuration such as opting into React 18 `createRoot`
 */
export const toMountPoint = (
  node: React.ReactNode,
  params: ToMountPointParams,
  options?: ToMountPointOptions
): MountPoint => {
  const concurrent = options?.concurrent === true;
  let mount: MountPoint & {
    __reactMount__?: React.ReactNode;
  };

  if (isParamsUsingPreferred(params)) {
    mount = (element: HTMLElement) => mountReactRoot(element, node, params, { concurrent });
  } else if (concurrent) {
    mount = (element: HTMLElement) => {
      const root = createRoot(element);
      root.render(<KibanaRenderContextProvider {...params}>{node}</KibanaRenderContextProvider>);
      return () => root.unmount();
    };
  } else {
    mount = (element: HTMLElement) => {
      ReactDOM.render(
        <KibanaRenderContextProvider {...params}>{node}</KibanaRenderContextProvider>,
        element
      );
      return () => {
        ReactDOM.unmountComponentAtNode(element);
      };
    };
  }

  // only used for tests and snapshots serialization
  if (process.env.NODE_ENV !== 'production') {
    mount.__reactMount__ = node;
  }

  return mount;
};
