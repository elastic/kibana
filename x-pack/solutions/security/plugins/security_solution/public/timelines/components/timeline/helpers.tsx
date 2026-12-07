/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEmpty, isNumber } from 'lodash/fp';

import type { Filter } from '@kbn/es-query';

import {
  utils_kql_prepareKQLParam as prepareKQLParam,
  utils_kql_prepareKQLStringParam as prepareKQLStringParam,
  utility_types_assertUnreachable as assertUnreachable,
} from '@kbn/security-solution-detection-common';
import {
  elementOrChildrenHasFocus,
  getFocusedAriaColindexCell,
  getTableSkipFocus,
  handleSkipFocus,
  stopPropagationAndPreventDefault,
} from '../../../common/utils/accessibility';
import type { BrowserFields } from '../../../common/containers/source';
import {
  checkIfFieldTypeIsDate,
  checkIfFieldTypeIsNested,
  convertDateFieldToQuery,
  convertNestedFieldToExistQuery,
  convertNestedFieldToQuery,
  type PrimitiveOrArrayOfPrimitives,
} from '../../../common/lib/kuery';
import type { DataProvider, DataProvidersAnd } from './data_providers/data_provider';
import { EXISTS_OPERATOR, IS_ONE_OF_OPERATOR, IS_OPERATOR } from './data_providers/data_provider';
import { type DataProviderType, DataProviderTypeEnum } from '../../../../common/api/timeline';
import { EVENTS_TABLE_CLASS_NAME } from './styles';

const buildQueryMatch = (
  dataProvider: DataProvider | DataProvidersAnd,
  browserFields: BrowserFields
) => {
  const {
    excluded,
    type,
    queryMatch: { field, operator, value },
  } = dataProvider;

  const isFieldTypeNested = checkIfFieldTypeIsNested(field, browserFields);
  const isExcluded = excluded ? 'NOT ' : '';

  switch (operator) {
    case IS_OPERATOR:
      return handleIsOperator({ browserFields, field, isExcluded, isFieldTypeNested, type, value });

    case EXISTS_OPERATOR:
      return `${isExcluded}${buildExistsQueryMatch({ browserFields, field, isFieldTypeNested })}`;

    case IS_ONE_OF_OPERATOR:
      return handleIsOneOfOperator({ field, isExcluded, value });

    default:
      assertUnreachable(operator);
  }
};

export const buildGlobalQuery = (dataProviders: DataProvider[], browserFields: BrowserFields) =>
  dataProviders
    .reduce((queries: string[], dataProvider: DataProvider) => {
      const flatDataProviders = [dataProvider, ...dataProvider.and];
      const activeDataProviders = flatDataProviders.filter(
        (flatDataProvider) => flatDataProvider.enabled
      );

      if (!activeDataProviders.length) return queries;

      const activeDataProvidersQueries = activeDataProviders.map((activeDataProvider) =>
        buildQueryMatch(activeDataProvider, browserFields)
      );

      const activeDataProvidersQueryMatch = activeDataProvidersQueries.join(' and ');

      return [...queries, activeDataProvidersQueryMatch];
    }, [])
    .filter((queriesItem) => !isEmpty(queriesItem))
    .reduce((globalQuery: string, queryMatch: string, index: number, queries: string[]) => {
      if (queries.length <= 1) return queryMatch;

      return !index ? `(${queryMatch})` : `${globalQuery} or (${queryMatch})`;
    }, '');

/**
 * The CSS class name of a "stateful event", which appears in both
 * the `Timeline` and the `Events Viewer` widget
 */
export const STATEFUL_EVENT_CSS_CLASS_NAME = 'event-column-view';

export const EVENTS_COUNT_BUTTON_CLASS_NAME = 'local-events-count-button';

/** Returns true if the events table has focus */
export const tableHasFocus = (containerElement: HTMLElement | null): boolean =>
  elementOrChildrenHasFocus(
    containerElement?.querySelector<HTMLDivElement>(`.${EVENTS_TABLE_CLASS_NAME}`)
  );

/**
 * This function has a side effect. It will skip focus "after" or "before"
 * Timeline's events table, with exceptions as noted below.
 *
 * If the currently-focused table cell has additional focusable children,
 * i.e. action buttons, draggables, or always-open popover content, the
 * browser's "natural" focus management will determine which element is
 * focused next.
 */
export const onTimelineTabKeyPressed = ({
  containerElement,
  keyboardEvent,
  onSkipFocusBeforeEventsTable,
  onSkipFocusAfterEventsTable,
}: {
  containerElement: HTMLElement | null;
  keyboardEvent: React.KeyboardEvent;
  onSkipFocusBeforeEventsTable: () => void;
  onSkipFocusAfterEventsTable: () => void;
}) => {
  const { shiftKey } = keyboardEvent;

  const eventsTableSkipFocus = getTableSkipFocus({
    containerElement,
    getFocusedCell: getFocusedAriaColindexCell,
    shiftKey,
    tableHasFocus,
    tableClassName: EVENTS_TABLE_CLASS_NAME,
  });

  if (eventsTableSkipFocus !== 'SKIP_FOCUS_NOOP') {
    stopPropagationAndPreventDefault(keyboardEvent);
    handleSkipFocus({
      onSkipFocusBackwards: onSkipFocusBeforeEventsTable,
      onSkipFocusForward: onSkipFocusAfterEventsTable,
      skipFocus: eventsTableSkipFocus,
    });
  }
};

/**
 * Focuses the utility bar action contained by the provided `containerElement`
 * when a valid container is provided
 */
export const focusUtilityBarAction = (containerElement: HTMLElement | null) => {
  containerElement
    ?.querySelector<HTMLButtonElement>('div.siemUtilityBar__action:last-of-type button')
    ?.focus();
};

/**
 * Resets keyboard focus on the page
 */
export const resetKeyboardFocus = () => {
  document.body.focus();
};

interface OperatorHandler {
  field: string;
  isExcluded: string;
  value: PrimitiveOrArrayOfPrimitives;
}

export const handleIsOperator = ({
  browserFields,
  field,
  isExcluded,
  isFieldTypeNested,
  type,
  value,
}: OperatorHandler & {
  browserFields: BrowserFields;
  isFieldTypeNested: boolean;
  type?: DataProviderType;
}) => {
  if (!isPrimitiveArray(value)) {
    return `${isExcluded}${
      type !== DataProviderTypeEnum.template
        ? buildIsQueryMatch({ browserFields, field, isFieldTypeNested, value })
        : buildExistsQueryMatch({ browserFields, field, isFieldTypeNested })
    }`;
  } else {
    return `${isExcluded}${field} : ${JSON.stringify(value)}`;
  }
};

const handleIsOneOfOperator = ({ field, isExcluded, value }: OperatorHandler) => {
  if (isPrimitiveArray(value)) {
    return `${isExcluded}${buildIsOneOfQueryMatch({ field, value })}`;
  } else {
    return `${isExcluded}${field} : ${JSON.stringify(value)}`;
  }
};

export const buildIsQueryMatch = ({
  browserFields,
  field,
  isFieldTypeNested,
  value,
}: {
  browserFields: BrowserFields;
  field: string;
  isFieldTypeNested: boolean;
  value: string | number | boolean;
}): string => {
  if (isFieldTypeNested) {
    return convertNestedFieldToQuery(field, value, browserFields);
  } else if (checkIfFieldTypeIsDate(field, browserFields)) {
    return convertDateFieldToQuery(field, value);
  } else {
    return `${field} : ${prepareKQLParam(value)}`;
  }
};

export const buildExistsQueryMatch = ({
  browserFields,
  field,
  isFieldTypeNested,
}: {
  browserFields: BrowserFields;
  field: string;
  isFieldTypeNested: boolean;
}): string => {
  return isFieldTypeNested
    ? convertNestedFieldToExistQuery(field, browserFields).trim()
    : `${field} ${EXISTS_OPERATOR}`.trim();
};

export const buildIsOneOfQueryMatch = ({
  field,
  value,
}: {
  field: string;
  value: Array<string | number | boolean>;
}): string => {
  const trimmedField = field.trim();
  if (value.length) {
    return `${trimmedField} : (${value
      .map((item) => (isNumber(item) ? item : prepareKQLStringParam(String(item).trim())))
      .join(' OR ')})`;
  }
  return `${trimmedField} : ''`;
};

export const isPrimitiveArray = (value: unknown): value is Array<string | number | boolean> =>
  Array.isArray(value) &&
  (value.every((x) => typeof x === 'string') || value.every((x) => typeof x === 'number'));

export const TIMELINE_FILTER_DROP_AREA = 'timeline-filter-drop-area';

export const getNonDropAreaFilters = (filters: Filter[] = []) =>
  filters.filter((f: Filter) => f.meta.controlledBy !== TIMELINE_FILTER_DROP_AREA);

export const isFullScreen = ({
  globalFullScreen,
  isActiveTimelines,
  timelineFullScreen,
}: {
  globalFullScreen: boolean;
  isActiveTimelines: boolean;
  timelineFullScreen: boolean;
}) =>
  (isActiveTimelines && timelineFullScreen) || (isActiveTimelines === false && globalFullScreen);
