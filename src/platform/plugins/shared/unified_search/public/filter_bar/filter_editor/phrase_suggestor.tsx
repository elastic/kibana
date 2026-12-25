/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { KibanaReactContextValue } from '@kbn/kibana-react-plugin/public';
import { withKibana } from '@kbn/kibana-react-plugin/public';
import type { SuggestionsAbstraction } from '@kbn/kql/public';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import { debounce } from 'lodash';

import type { Filter } from '@kbn/es-query';
import { buildQueryFromFilters } from '@kbn/es-query';
import type { FilterableField, FilterableSource } from '@kbn/data-source';
import type { IUnifiedSearchPluginServices } from '../../types';

export interface PhraseSuggestorProps {
  kibana: KibanaReactContextValue<IUnifiedSearchPluginServices>;
  indexPattern: FilterableSource;
  field: FilterableField;
  timeRangeForSuggestionsOverride?: boolean;
  filtersForSuggestions?: Filter[];
  suggestionsAbstraction?: SuggestionsAbstraction;
}

export interface PhraseSuggestorState {
  suggestions: string[];
  isLoading: boolean;
  searchValue: string;
}

/**
 * Since both "phrase" and "phrases" filter inputs suggest values (if enabled and the field is
 * aggregatable), we pull out the common logic for requesting suggestions into this component
 * which both of them extend.
 */
export class PhraseSuggestorUI<T extends PhraseSuggestorProps> extends React.Component<
  T,
  PhraseSuggestorState
> {
  private services = this.props.kibana.services;
  private abortController?: AbortController;
  public state: PhraseSuggestorState = {
    suggestions: [],
    isLoading: false,
    searchValue: '',
  };

  public componentDidMount() {
    this.updateSuggestions();
  }

  public componentWillUnmount() {
    if (this.abortController) this.abortController.abort();
  }

  protected isSuggestingValues() {
    const shouldSuggestValues = this.services.uiSettings.get(
      UI_SETTINGS.FILTERS_EDITOR_SUGGEST_VALUES
    );
    const { field } = this.props;
    const isVersionFieldType = field?.esTypes?.includes('version');

    return (
      // suggestions don't work for version fields
      shouldSuggestValues &&
      field &&
      field.aggregatable &&
      field.type === 'string' &&
      !isVersionFieldType
    );
  }

  protected getSuggestions(): string[] {
    const { searchValue, suggestions } = this.state;
    // Keep the empty suggestion out of text searches so its display label cannot match typed text.
    return searchValue ? suggestions.filter((suggestion) => suggestion !== '') : suggestions;
  }

  protected onSearchChange = (searchValue: string) => {
    this.setState({ isLoading: true, searchValue });
    this.updateSuggestions(searchValue);
  };

  protected updateSuggestions = debounce(async (query: string = '') => {
    if (this.abortController) this.abortController.abort();
    this.abortController = new AbortController();
    const { indexPattern, field, timeRangeForSuggestionsOverride, filtersForSuggestions } = this
      .props as PhraseSuggestorProps;
    if (!field || !this.isSuggestingValues()) {
      return;
    }
    this.setState({ isLoading: true });
    const suggestions = await this.services.kql.autocomplete.getValueSuggestions({
      indexPattern,
      field,
      query,
      signal: this.abortController.signal,
      useTimeRange: timeRangeForSuggestionsOverride,
      boolFilter: buildQueryFromFilters(filtersForSuggestions, undefined).filter,
      method: filtersForSuggestions?.length ? 'terms_agg' : undefined,
      querySuggestionKey: this.props.suggestionsAbstraction?.type,
    });

    this.setState({ suggestions, isLoading: false });
  }, 500);
}

export const PhraseSuggestor = withKibana(PhraseSuggestorUI as any);
