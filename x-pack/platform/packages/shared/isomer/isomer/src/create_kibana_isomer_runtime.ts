/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { IsomerRuntime, IsomerRuntimeOptions } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { i18n } from '@kbn/i18n';

export type KibanaIsomerRuntimeOptions<THostContext = unknown> = Omit<
  IsomerRuntimeOptions<THostContext, StyledRenderContext>,
  'defaultAriaLabel'
>;

/** An Isomer runtime whose renderers resolve style handles through `resolveClassName`. */
export type KibanaIsomerRuntime<THostContext = unknown> = IsomerRuntime<
  THostContext,
  StyledRenderContext
>;

/**
 * Creates an Isomer runtime with Kibana defaults. React renders are styled with no setup: they
 * wrap in the `.isomer` root, and the packs' `distillery` writes the CSS they use to the
 * document. Browser code must load it lazily, because the runtime imports `react-dom/server`.
 */
// TODO(elastic/isomer#523): build on `@elastic/isomer-runtime/core`, with `html` and `snapshot`
// passed in by server code, so browser code can import this eagerly.
export const createKibanaIsomerRuntime = <THostContext = unknown>({
  react,
  ...options
}: KibanaIsomerRuntimeOptions<THostContext>): KibanaIsomerRuntime<THostContext> =>
  createIsomerRuntime<THostContext, StyledRenderContext>({
    ...options,
    react: { wrapper: true, ...react },
    defaultAriaLabel: i18n.translate('xpack.isomer.defaultAriaLabel', {
      defaultMessage: 'Content',
    }),
  });
