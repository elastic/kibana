/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PackDistillery } from '@elastic/isomer-sdk';
import { isomerDistillery, isomerRenderOptions } from './distillery';
import { collectRootStyles } from './root_styles';

const { artifactCollector, registry, renderStyles } = isomerDistillery;

/**
 * The `distillery` of Kibana's Isomer packs: {@link isomerDistillery}, with the wrapper's root styles in every
 * collector and the Borealis dark variation applied for the render's scheme.
 */
export const isomerPackDistillery = {
  registry,
  artifactCollector: (names: 'readable') => {
    const collector = artifactCollector(names);
    collectRootStyles(collector);
    return collector;
  },
  renderStyles: (
    collector: Parameters<typeof renderStyles>[0],
    resolver?: undefined,
    options?: { readonly scheme?: 'light' | 'dark' }
  ) => renderStyles(collector, resolver, isomerRenderOptions(options?.scheme)),
} satisfies PackDistillery;
