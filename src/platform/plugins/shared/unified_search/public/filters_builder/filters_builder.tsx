/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useReducer, useCallback, useState, useRef } from 'react';
import type { DragDropContextProps } from '@elastic/eui';
import { EuiDragDropContext, useEuiPaddingSize } from '@elastic/eui';
import { type Filter, BooleanRelation, compareFilters } from '@kbn/es-query';
import type { SuggestionsAbstraction } from '@kbn/kql/public';
import type { FilterableSource } from '@kbn/data-source';
import { FiltersBuilderContextType } from './context';
import { FilterGroup } from './filter_group';
import { type FiltersBuilderActions, FiltersBuilderReducer } from './reducer';
import { getPathInArray } from './utils';
import type { FilterLocation } from './types';
import { filtersBuilderCss } from './filters_builder.styles';

export interface FiltersBuilderProps {
  filters: Filter[];
  dataView: FilterableSource;
  onChange: (filters: Filter[]) => void;
  timeRangeForSuggestionsOverride?: boolean;
  filtersForSuggestions?: Filter[];
  maxDepth?: number;
  hideOr?: boolean;
  disabled?: boolean;
  suggestionsAbstraction?: SuggestionsAbstraction;
  filtersCount?: number;
}

const rootLevelConditionType = BooleanRelation.AND;
const DEFAULT_MAX_DEPTH = 10;

export function FiltersBuilder({
  onChange,
  dataView,
  filters,
  timeRangeForSuggestionsOverride,
  filtersForSuggestions,
  maxDepth = DEFAULT_MAX_DEPTH,
  hideOr = false,
  disabled = false,
  suggestionsAbstraction,
  filtersCount,
}: FiltersBuilderProps) {
  const filtersRef = useRef(filters);
  const [state, rawDispatch] = useReducer(FiltersBuilderReducer, { filters });
  const stateRef = useRef(state);
  stateRef.current = state;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [dropTarget, setDropTarget] = useState('');
  const sPaddingSize = useEuiPaddingSize('s');

  // Notify the parent synchronously inside the event handler instead of from a passive useEffect:
  // under createRoot, state updates triggered from passive effects run at default priority and can
  // commit after a follow-up discrete event in the same user gesture (e.g. input blur then Save click).
  const dispatch = useCallback((action: FiltersBuilderActions) => {
    const nextState = FiltersBuilderReducer(stateRef.current, action);
    stateRef.current = nextState;
    rawDispatch(action);
    if (nextState.filters !== filtersRef.current) {
      filtersRef.current = nextState.filters;
      onChangeRef.current(nextState.filters);
    }
  }, []);

  useEffect(() => {
    if (
      !compareFilters(filters, filtersRef.current, {
        index: true,
        state: true,
        negate: true,
        disabled: true,
        alias: true,
      })
    ) {
      filtersRef.current = filters;
      stateRef.current = { filters };
      rawDispatch({ type: 'updateFilters', payload: { filters } });
    }
  }, [filters]);

  const handleMoveFilter = useCallback(
    (from: FilterLocation, to: FilterLocation, booleanRelation: BooleanRelation) => {
      if (from.path === to.path) {
        return null;
      }

      dispatch({
        type: 'moveFilter',
        payload: {
          from,
          to,
          booleanRelation,
          dataView,
        },
      });
    },
    [dataView, dispatch]
  );

  const onDragEnd: DragDropContextProps['onDragEnd'] = (args) => {
    const { combine, source, destination } = args;
    if (source && destination) {
      handleMoveFilter(
        { path: source.droppableId, index: source.index },
        { path: destination.droppableId, index: destination.index },
        BooleanRelation.AND
      );
    }

    if (source && combine) {
      const path = getPathInArray(combine.droppableId);
      handleMoveFilter(
        { path: source.droppableId, index: source.index },
        { path: combine.droppableId, index: path.at(-1) ?? 0 },
        BooleanRelation.OR
      );
    }
    setDropTarget('');
  };

  const onDragActive: DragDropContextProps['onDragUpdate'] = ({ destination, combine }) => {
    if (destination) {
      setDropTarget(destination.droppableId);
    }

    if (combine) {
      setDropTarget(combine.droppableId);
    }
  };

  return (
    <div className={filtersBuilderCss(sPaddingSize)}>
      <FiltersBuilderContextType.Provider
        value={{
          globalParams: { hideOr, maxDepth },
          dataView,
          dispatch,
          dropTarget,
          timeRangeForSuggestionsOverride,
          filtersForSuggestions,
          disabled,
          suggestionsAbstraction,
        }}
      >
        <EuiDragDropContext onDragEnd={onDragEnd} onDragUpdate={onDragActive}>
          <FilterGroup
            filters={state.filters}
            booleanRelation={rootLevelConditionType}
            path={''}
            filtersCount={filtersCount}
          />
        </EuiDragDropContext>
      </FiltersBuilderContextType.Provider>
    </div>
  );
}
