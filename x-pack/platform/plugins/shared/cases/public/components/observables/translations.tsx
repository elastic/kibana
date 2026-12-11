/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const ADD_OBSERVABLE = i18n.translate('xpack.cases.caseView.observables.addObservable', {
  defaultMessage: 'Add observable',
});

export const EDIT_OBSERVABLE = i18n.translate('xpack.cases.caseView.observables.edit', {
  defaultMessage: 'Edit observable',
});

export const NO_OBSERVABLES = i18n.translate(
  'xpack.cases.caseView.observables.noObservablesAvailable',
  {
    defaultMessage: 'No observables available',
  }
);

export const SHOWING_OBSERVABLES = (totalObservables: number) =>
  i18n.translate('xpack.cases.caseView.observables.showingObservablesTitle', {
    values: { totalObservables },
    defaultMessage:
      'Showing {totalObservables} {totalObservables, plural, =1 {observable} other {observables}}',
  });

export const OBSERVABLES_TABLE = i18n.translate(
  'xpack.cases.caseView.observables.observablesTable',
  {
    defaultMessage: 'Observables table',
  }
);

export const SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.cases.caseView.observables.searchPlaceholder',
  {
    defaultMessage: 'Search observables',
  }
);

export const DATE_ADDED = i18n.translate('xpack.cases.caseView.observables.dateAdded', {
  defaultMessage: 'Date added',
});

export const OBSERVABLE_TYPE = i18n.translate('xpack.cases.caseView.observables.type', {
  defaultMessage: 'Type',
});

export const OBSERVABLE_VALUE = i18n.translate('xpack.cases.caseView.observables.value', {
  defaultMessage: 'Name',
});

export const OBSERVABLE_DESCRIPTION = i18n.translate(
  'xpack.cases.caseView.observables.description',
  {
    defaultMessage: 'Description',
  }
);

export const OBSERVABLE_ACTIONS = i18n.translate('xpack.cases.caseView.observables.actions', {
  defaultMessage: 'Actions',
});

export const DELETE_OBSERVABLE = i18n.translate('xpack.cases.caseView.observables.delete', {
  defaultMessage: 'Delete observable',
});

export const CANCEL = i18n.translate('xpack.cases.caseView.observables.cancel', {
  defaultMessage: 'Cancel',
});

export const SELECT_OBSERVABLE_VALUE_PLACEHOLDER = i18n.translate(
  'xpack.cases.caseView.observables.addObservableModal.selectValue',
  {
    defaultMessage: 'Enter value name',
  }
);

export const SELECT_OBSERVABLE_TYPE_PLACEHOLDER = i18n.translate(
  'xpack.cases.caseView.observables.addObservableModal.selectType',
  {
    defaultMessage: 'Select type',
  }
);

export const SELECT_OBSERVABLE_DESCRIPTION_PLACEHOLDER = i18n.translate(
  'xpack.cases.caseView.observables.addObservableModal.selectDescription',
  {
    defaultMessage: 'Provide additional information about the observable',
  }
);

export const DELETE_OBSERVABLE_CONFIRM = i18n.translate(
  'xpack.cases.caseView.observables.deleteConfirmation',
  {
    defaultMessage: 'Are you sure you want to delete this observable?',
  }
);

export const SAVE_OBSERVABLE = i18n.translate('xpack.cases.caseView.observables.save', {
  defaultMessage: 'Save observable',
});

export const ADDED = (type: string, value: string) =>
  i18n.translate('xpack.cases.caseView.observables.added', {
    defaultMessage: 'observable value "{value}" of type {type} added',
    values: { type, value },
  });

export const PLATINUM_NOTICE = i18n.translate('xpack.cases.caseView.observables.platinumNotice', {
  defaultMessage:
    'In order to assign observables to cases, you must be subscribed to an Elastic Platinum license',
});

export const REQUIRED_VALUE = i18n.translate('xpack.cases.caseView.observables.requiredValue', {
  defaultMessage: 'Value is required',
});

export const INVALID_VALUE = i18n.translate('xpack.cases.caseView.observables.invalidValue', {
  defaultMessage: 'Value is invalid',
});

export const INVALID_EMAIL = i18n.translate('xpack.cases.caseView.observables.invalidEmail', {
  defaultMessage: 'Value should be a valid email',
});

export const FIELD_LABEL_VALUE = i18n.translate('xpack.cases.caseView.observables.labelValue', {
  defaultMessage: 'Value',
});

export const FIELD_LABEL_DESCRIPTION = i18n.translate(
  'xpack.cases.caseView.observables.labelDescription',
  {
    defaultMessage: 'Description',
  }
);

export const FIELD_LABEL_TYPE = i18n.translate('xpack.cases.caseView.observables.labelType', {
  defaultMessage: 'Type',
});

export const EXTRACT_OBSERVABLES_LABEL = i18n.translate(
  'xpack.cases.caseView.observables.extractObservablesLabel',
  {
    defaultMessage: 'Auto-extract observables',
  }
);

export const AGENT_ID = i18n.translate('xpack.cases.caseView.observables.agentId', {
  defaultMessage: 'Agent id',
});

export const HOST_NAME = i18n.translate('xpack.cases.caseView.observables.hostName', {
  defaultMessage: 'Host name',
});

export const IP = i18n.translate('xpack.cases.caseView.observables.ip', {
  defaultMessage: 'IP',
});

export const FILE_PATH = i18n.translate('xpack.cases.caseView.observables.filePath', {
  defaultMessage: 'File path',
});

export const FILE_HASH = i18n.translate('xpack.cases.caseView.observables.fileHash', {
  defaultMessage: 'File hash',
});

export const DOMAIN = i18n.translate('xpack.cases.caseView.observables.domain', {
  defaultMessage: 'Domain',
});

export const DEFAULT_OBSERVABLE_TYPES_MODAL_BUTTON_ARIA_LABEL = i18n.translate(
  'xpack.cases.caseView.observables.defaultObservableTypesModalButtonAriaLabel',
  {
    defaultMessage: 'Default observable types modal button',
  }
);

export const DEFAULT_OBSERVABLE_TYPES_MODAL_DESCRIPTION = i18n.translate(
  'xpack.cases.caseView.observables.defaultObservableTypesModalDescription',
  {
    defaultMessage:
      'When auto-extract observables is on, available values from the following ECS fields are added as observables.',
  }
);

export const SELECTED_OBSERVABLES = (count: number) =>
  i18n.translate('xpack.cases.caseView.observables.selectedObservables', {
    values: { count },
    defaultMessage: '{count} selected',
  });

export const BULK_ACTIONS = i18n.translate('xpack.cases.caseView.observables.bulkActions', {
  defaultMessage: 'Bulk actions',
});

export const BULK_DELETE_OBSERVABLES = i18n.translate(
  'xpack.cases.caseView.observables.bulkDelete',
  {
    defaultMessage: 'Delete',
  }
);

export const BULK_DELETE_TITLE = (count: number) =>
  i18n.translate('xpack.cases.caseView.observables.bulkDeleteTitle', {
    values: { count },
    defaultMessage: 'Delete {count, plural, one {# observable} other {# observables}}?',
  });

export const BULK_DELETE_MESSAGE = (count: number) =>
  i18n.translate('xpack.cases.caseView.observables.bulkDeleteMessage', {
    values: { count },
    defaultMessage:
      'Are you sure you want to delete {count, plural, one {this observable} other {these observables}}?',
  });

export const DELETED_OBSERVABLE_TYPE = i18n.translate(
  'xpack.cases.caseView.observables.deletedObservableType',
  {
    defaultMessage: 'Deleted type',
  }
);

export const FILTER_OBSERVABLES_BY_TYPE = i18n.translate(
  'xpack.cases.caseView.observables.filterByType',
  {
    defaultMessage: 'Observable type',
  }
);

export const OBSERVABLE_TYPE_FILTER_BUTTON = (selection: string) =>
  i18n.translate('xpack.cases.caseView.observables.typeFilter.button', {
    values: { selection },
    defaultMessage: 'Type: {selection}',
  });

export const OBSERVABLE_TYPE_FILTER_ALL = i18n.translate(
  'xpack.cases.caseView.observables.typeFilter.all',
  {
    defaultMessage: 'All',
  }
);

export const OBSERVABLE_TYPE_FILTER_MORE = (labels: string, count: number) =>
  i18n.translate('xpack.cases.caseView.observables.typeFilter.more', {
    values: { labels, count },
    defaultMessage: '{labels} +{count}',
  });

export const OBSERVABLE_TYPE_FILTER_SEARCH = i18n.translate(
  'xpack.cases.caseView.observables.typeFilter.search',
  {
    defaultMessage: 'Search types',
  }
);

export const OBSERVABLE_TYPE_FILTER_BUILT_IN_GROUP = i18n.translate(
  'xpack.cases.caseView.observables.typeFilter.builtInGroup',
  {
    defaultMessage: 'Built-in',
  }
);

export const OBSERVABLE_TYPE_FILTER_CUSTOM_GROUP = i18n.translate(
  'xpack.cases.caseView.observables.typeFilter.customGroup',
  {
    defaultMessage: 'Custom',
  }
);

export const OBSERVABLE_TYPE_FILTER_CLEAR = i18n.translate(
  'xpack.cases.caseView.observables.typeFilter.clear',
  {
    defaultMessage: 'Clear',
  }
);

export const NO_MATCHING_OBSERVABLES = i18n.translate(
  'xpack.cases.caseView.observables.noMatchingObservables',
  {
    defaultMessage: 'No observables match the selected types',
  }
);

export const OBSERVABLES_LOAD_ERROR = i18n.translate('xpack.cases.caseView.observables.loadError', {
  defaultMessage: "We couldn't load the observables. Select Refresh to try again.",
});

export const OBSERVABLES_PAGINATION = i18n.translate(
  'xpack.cases.caseView.observables.pagination',
  {
    defaultMessage: 'Observables pages',
  }
);

export const OBSERVABLES_ROWS_PER_PAGE = (rowsPerPage: number) =>
  i18n.translate('xpack.cases.caseView.observables.rowsPerPage', {
    values: { rowsPerPage },
    defaultMessage: 'Rows per page: {rowsPerPage}',
  });

export const OBSERVABLES_ROWS_PER_PAGE_MENU = i18n.translate(
  'xpack.cases.caseView.observables.rowsPerPageMenu',
  {
    defaultMessage: 'Rows per page',
  }
);

export const OBSERVABLES_ROWS_PER_PAGE_OPTION = (rowsPerPage: number) =>
  i18n.translate('xpack.cases.caseView.observables.rowsPerPageOption', {
    values: { rowsPerPage },
    defaultMessage: '{rowsPerPage} rows',
  });

export const OBSERVABLES_PAGE_RANGE = (first: number, last: number, total: number) =>
  i18n.translate('xpack.cases.caseView.observables.pageRange', {
    values: { first, last, total },
    defaultMessage: '{first}–{last} of {total}',
  });

export const OBSERVABLES_PREVIOUS_PAGE = i18n.translate(
  'xpack.cases.caseView.observables.previousPage',
  {
    defaultMessage: 'Previous page',
  }
);

export const OBSERVABLES_NEXT_PAGE = i18n.translate('xpack.cases.caseView.observables.nextPage', {
  defaultMessage: 'Next page',
});

export const OBSERVABLES_LIMIT_USAGE = (total: number, limit: number) =>
  i18n.translate('xpack.cases.caseView.observables.limitUsage', {
    values: { total, limit },
    defaultMessage: '{total, number} of {limit, number} observables',
  });

export const OBSERVABLES_LIMIT_EXCEEDED_USAGE = (total: number, limit: number) =>
  i18n.translate('xpack.cases.caseView.observables.limitExceededUsage', {
    values: { total, limit },
    defaultMessage: '{total, number} observables, over the limit of {limit, number}',
  });

export const OBSERVABLES_LIMIT_NEAR_TITLE = (total: number, limit: number) =>
  i18n.translate('xpack.cases.caseView.observables.limitNearTitle', {
    values: { total, limit },
    defaultMessage: 'This case holds {total, number} of {limit, number} observables',
  });

export const OBSERVABLES_LIMIT_NEAR_DESCRIPTION = i18n.translate(
  'xpack.cases.caseView.observables.limitNearDescription',
  {
    defaultMessage:
      'Observables over the limit are not added, including ones extracted from attached alerts.',
  }
);

export const OBSERVABLES_LIMIT_REACHED_TITLE = (limit: number) =>
  i18n.translate('xpack.cases.caseView.observables.limitReachedTitle', {
    values: { limit },
    defaultMessage: 'This case holds the maximum of {limit, number} observables',
  });

export const OBSERVABLES_LIMIT_EXCEEDED_TITLE = (limit: number) =>
  i18n.translate('xpack.cases.caseView.observables.limitExceededTitle', {
    values: { limit },
    defaultMessage: 'This case holds more than the maximum of {limit, number} observables',
  });

/** A case past the limit, such as one filled before the limit was lowered, is told apart. */
export const getLimitReachedTitle = (total: number, limit: number): string =>
  total > limit ? OBSERVABLES_LIMIT_EXCEEDED_TITLE(limit) : OBSERVABLES_LIMIT_REACHED_TITLE(limit);

export const OBSERVABLES_LIMIT_REACHED_DESCRIPTION = i18n.translate(
  'xpack.cases.caseView.observables.limitReachedDescription',
  {
    defaultMessage:
      'New observables are not added, including ones extracted from attached alerts. Delete observables to make room for new ones.',
  }
);
