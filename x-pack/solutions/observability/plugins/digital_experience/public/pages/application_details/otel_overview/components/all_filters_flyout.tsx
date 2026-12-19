/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_NAMES,
  type OverviewFilterName,
} from '../../../../../common/overview_filters';
import {
  encodeOverviewFilters,
  OVERVIEW_FILTERS_PARAM_MAX_LENGTH,
} from '../../../../../common/overview_filters_param';
import { FILTERS_TOO_LONG } from '../../../../components/facet_controls';
import { FacetFlyout } from '../../../../components/facet_flyout';
import { useFilterDraft } from '../../../../hooks/use_filter_flyout';
import { OVERVIEW_FACETS } from './overview_filters';
import { SavedViewsMenu } from './saved_views_menu';

export function AllFiltersFlyout({
  onApply,
  ...props
}: Pick<
  React.ComponentProps<typeof FacetFlyout<OverviewFilterName>>,
  'tab' | 'options' | 'filters' | 'formatters' | 'onApply' | 'flyout' | 'isLoading' | 'environments'
>) {
  const [draft, setDraft] = useFilterDraft(props.filters);
  const tooLong = (encodeOverviewFilters(draft)?.length ?? 0) > OVERVIEW_FILTERS_PARAM_MAX_LENGTH;
  return (
    <FacetFlyout
      {...props}
      views={<SavedViewsMenu />}
      draft={draft}
      setDraft={setDraft}
      validationError={tooLong ? FILTERS_TOO_LONG : undefined}
      config={OVERVIEW_FACETS}
      textFields={{
        pageContains: {
          maxLength: OVERVIEW_FILTER_MAX_LENGTHS.pageContains,
          placeholder: i18n.translate(
            'xpack.digitalExperience.overview.filtersFlyout.textPlaceholder',
            {
              defaultMessage: 'Text in the URL, e.g. /checkout',
            }
          ),
        },
      }}
      onApply={(values) =>
        // setFilters merges a patch, so removals need explicit empty arrays.
        onApply(Object.fromEntries(OVERVIEW_FILTER_NAMES.map((name) => [name, values[name] ?? []])))
      }
    />
  );
}
