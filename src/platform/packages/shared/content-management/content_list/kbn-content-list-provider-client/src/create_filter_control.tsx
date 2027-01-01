/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type ComponentType } from 'react';
import { filter } from '@kbn/content-list-toolbar';
import { CustomFilterRenderer, type CustomFilterRendererProps } from './custom_filter_renderer';
import type { ResolvedContentListFilter } from './filters';

/** Options for {@link createFilterControl}. */
export interface CreateFilterControlOptions {
  /** Custom option renderer — see {@link CustomFilterRendererProps.renderOptionContent}. */
  renderOptionContent?: CustomFilterRendererProps['renderOptionContent'];
  /** `data-test-subj` for the filter popover button. */
  'data-test-subj'?: string;
}

/**
 * Builds a toolbar control for a filter registered in `features.filters`. Returns a new component
 * on each call, so define it at module scope.
 * @see {@link https://github.com/elastic/kibana/blob/main/docs-dev/content-list/toolbar.md#add-a-custom-filter | Add a custom filter}
 */
export const createFilterControl = (
  filterDefinition: ResolvedContentListFilter,
  { renderOptionContent, 'data-test-subj': dataTestSubj }: CreateFilterControlOptions = {}
): ComponentType<Record<never, never>> =>
  filter.createComponent<Record<never, never>>({
    resolve: () => ({
      type: 'custom_component',
      component: (props) => (
        <CustomFilterRenderer
          {...props}
          filterDefinition={filterDefinition}
          renderOptionContent={renderOptionContent}
          data-test-subj={dataTestSubj}
        />
      ),
    }),
  });
