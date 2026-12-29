/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export * from '../../common/translations';

export const TITLE = i18n.translate('xpack.cases.observableTypes.title', {
  defaultMessage: 'Observable types',
});

export const DESCRIPTION = i18n.translate('xpack.cases.observableTypes.description', {
  defaultMessage: 'Define observable types and which alert and event fields to extract them from.',
});

export const ADD_OBSERVABLE_TYPE = i18n.translate('xpack.cases.observableTypes.addObservableType', {
  defaultMessage: 'Add observable type',
});

export const OBSERVABLE_TYPE_LABEL = i18n.translate('xpack.cases.observableTypes.fieldLabel', {
  defaultMessage: 'Name',
});

export const REQUIRED_FIELD = (fieldName: string): string =>
  i18n.translate('xpack.cases.observableTypes.requiredField', {
    values: { fieldName },
    defaultMessage: '{fieldName} is required.',
  });

export const DELETE_OBSERVABLE_TYPE_TITLE = (fieldName: string) =>
  i18n.translate('xpack.cases.observableTypes.deleteField', {
    values: { fieldName },
    defaultMessage: 'Delete observable type "{fieldName}"?',
  });

export const DELETE_OBSERVABLE_TYPE_DESCRIPTION = i18n.translate(
  'xpack.cases.observableTypes.deleteObservableTypeDescription',
  {
    defaultMessage: 'The observable type will be removed from all cases and data will be lost.',
  }
);

export const DELETE = i18n.translate('xpack.cases.observableTypes.options.Delete', {
  defaultMessage: 'Delete',
});

export const MAX_OBSERVABLE_TYPES_LIMIT = (maxObservableTypesLimit: number) =>
  i18n.translate('xpack.cases.observableTypes.maxObservableTypesLimit', {
    values: { maxObservableTypesLimit },
    defaultMessage: 'Maximum number of {maxObservableTypesLimit} observable types reached.',
  });

export const OBSERVABLE_TYPES_TABLE_CAPTION = i18n.translate(
  'xpack.cases.observableTypes.observableTypesTableCaption',
  {
    defaultMessage: 'Observable types and the alert fields they are extracted from',
  }
);

export const FIELDS_TABLE_CAPTION = i18n.translate(
  'xpack.cases.observableTypes.fieldsTableCaption',
  {
    defaultMessage: 'Alert fields that auto-extraction reads for this observable type',
  }
);

export const NAME_COLUMN = i18n.translate('xpack.cases.observableTypes.nameColumn', {
  defaultMessage: 'Name',
});

export const FIELDS_COLUMN = i18n.translate('xpack.cases.observableTypes.fieldsColumn', {
  defaultMessage: 'Fields',
});

export const EXTRACTED_FROM_COLUMN = i18n.translate(
  'xpack.cases.observableTypes.extractedFromColumn',
  {
    defaultMessage: 'Extracted from',
  }
);

export const EXTRACTED_FROM_MORE = (count: number) =>
  i18n.translate('xpack.cases.observableTypes.extractedFromMore', {
    values: { count },
    defaultMessage: '+{count} more',
  });

export const EXTRACT_COLUMN = i18n.translate('xpack.cases.observableTypes.extractColumn', {
  defaultMessage: 'Auto-extract',
});

export const FIELD_NAME_ARIA_LABEL = i18n.translate(
  'xpack.cases.observableTypes.fieldNameAriaLabel',
  {
    defaultMessage: 'Field name',
  }
);

export const ACTIONS_COLUMN = i18n.translate('xpack.cases.observableTypes.actionsColumn', {
  defaultMessage: 'Actions',
});

export const EXTRACT_FROM_FIELD = (fieldName: string) =>
  i18n.translate('xpack.cases.observableTypes.extractFromField', {
    values: { fieldName },
    defaultMessage: 'Extract values from {fieldName}',
  });

export const EXTRACTION_ON = i18n.translate('xpack.cases.observableTypes.extractionOn', {
  defaultMessage: 'Yes',
});

export const EXTRACTION_OFF = i18n.translate('xpack.cases.observableTypes.extractionOff', {
  defaultMessage: 'No',
});

export const EXTRACTION_STATUS = (total: number): string =>
  total === 0
    ? i18n.translate('xpack.cases.observableTypes.extractionStatusNoFields', {
        defaultMessage: 'No fields to extract from',
      })
    : i18n.translate('xpack.cases.observableTypes.extractionStatusOff', {
        defaultMessage: 'Extraction is off',
      });

export const ADD_FIELD_LABEL = i18n.translate('xpack.cases.observableTypes.addFieldLabel', {
  defaultMessage: 'Add a field',
});

export const ADD_FIELD_HELP = i18n.translate('xpack.cases.observableTypes.addFieldHelp', {
  defaultMessage:
    'Select an ECS field or enter the name of any field in the alert or event document. Extraction reads the flattened _source of the document, not runtime fields.',
});

export const SHOW_FIELDS = (typeLabel: string) =>
  i18n.translate('xpack.cases.observableTypes.showFields', {
    values: { typeLabel },
    defaultMessage: 'Show fields for {typeLabel}',
  });

export const HIDE_FIELDS = (typeLabel: string) =>
  i18n.translate('xpack.cases.observableTypes.hideFields', {
    values: { typeLabel },
    defaultMessage: 'Hide fields for {typeLabel}',
  });

export const FIELD_NAME_PLACEHOLDER = i18n.translate(
  'xpack.cases.observableTypes.fieldNamePlaceholder',
  {
    defaultMessage: 'Search ECS fields or enter a field name',
  }
);

export const ADD_FIELD = i18n.translate('xpack.cases.observableTypes.addField', {
  defaultMessage: 'Add',
});

export const REMOVE_FIELD = (fieldName: string) =>
  i18n.translate('xpack.cases.observableTypes.removeField', {
    values: { fieldName },
    defaultMessage: 'Remove {fieldName}',
  });

export const DUPLICATE_FIELD = i18n.translate('xpack.cases.observableTypes.duplicateField', {
  defaultMessage: 'This field is already in the list.',
});

export const MAX_FIELDS_LIMIT = (maxFields: number) =>
  i18n.translate('xpack.cases.observableTypes.maxFieldsLimit', {
    values: { maxFields },
    defaultMessage: 'Maximum number of {maxFields} fields reached.',
  });

export const RESET_TO_DEFAULTS = i18n.translate('xpack.cases.observableTypes.resetToDefaults', {
  defaultMessage: 'Reset fields to defaults',
});

export const RESET_OBSERVABLE_TYPE_TITLE = (label: string) =>
  i18n.translate('xpack.cases.observableTypes.resetObservableTypeTitle', {
    values: { label },
    defaultMessage: 'Reset fields of {label}?',
  });

export const RESET_OBSERVABLE_TYPE_DESCRIPTION = i18n.translate(
  'xpack.cases.observableTypes.resetObservableTypeDescription',
  {
    defaultMessage:
      'The fields that you added are removed. The default fields return to their default settings.',
  }
);

export const RESET = i18n.translate('xpack.cases.observableTypes.reset', {
  defaultMessage: 'Reset',
});

export const CANCEL = i18n.translate('xpack.cases.observableTypes.cancel', {
  defaultMessage: 'Cancel',
});

export const VALUE_PATTERN_LABEL = i18n.translate('xpack.cases.observableTypes.valuePatternLabel', {
  defaultMessage: 'Match pattern (optional)',
});

export const VALUE_PATTERN_COLUMN = i18n.translate(
  'xpack.cases.observableTypes.valuePatternColumn',
  {
    defaultMessage: 'Match pattern',
  }
);

export const MATCH_PATTERN_TOOLTIP = i18n.translate(
  'xpack.cases.observableTypes.matchPatternTooltip',
  {
    defaultMessage:
      'Values must match this regular expression to be extracted. If empty, all values are allowed.',
  }
);

export const NO_VALUE_PATTERN = i18n.translate('xpack.cases.observableTypes.noValuePattern', {
  defaultMessage: 'All values',
});

export const VALUE_PATTERN_HELP = i18n.translate('xpack.cases.observableTypes.valuePatternHelp', {
  defaultMessage:
    'Extract only the values that match this regular expression. Leave empty to extract all values.',
});

export const VALUE_PATTERN_PLACEHOLDER = i18n.translate(
  'xpack.cases.observableTypes.valuePatternPlaceholder',
  {
    defaultMessage: 'For example, ^E[0-9]+$',
  }
);

export const INVALID_VALUE_PATTERN = i18n.translate(
  'xpack.cases.observableTypes.invalidValuePattern',
  {
    defaultMessage:
      'The match pattern is not a valid regular expression. Lookaheads, lookbehinds and backreferences are not supported.',
  }
);

export const EXCLUDED_VALUES_COLUMN = i18n.translate(
  'xpack.cases.observableTypes.excludedValuesColumn',
  {
    defaultMessage: 'Excluded values',
  }
);

export const EXCLUDED_VALUES_PLACEHOLDER = i18n.translate(
  'xpack.cases.observableTypes.excludedValuesPlaceholder',
  {
    defaultMessage: 'Add a value to exclude',
  }
);

export const EXCLUDED_VALUES_HINT = i18n.translate(
  'xpack.cases.observableTypes.excludedValuesHint',
  {
    defaultMessage: 'Values listed here are not extracted.',
  }
);

export const EXCLUDED_VALUES_FOR_FIELD = (fieldName: string) =>
  i18n.translate('xpack.cases.observableTypes.excludedValuesForField', {
    values: { fieldName },
    defaultMessage: 'Excluded values for {fieldName}',
  });

export const EXCLUDED_VALUE_DUPLICATE = i18n.translate(
  'xpack.cases.observableTypes.excludedValueDuplicate',
  {
    defaultMessage: 'This value is already excluded.',
  }
);

export const EXCLUDED_VALUE_TOO_LONG = (maxLength: number) =>
  i18n.translate('xpack.cases.observableTypes.excludedValueTooLong', {
    values: { maxLength },
    defaultMessage: 'A value can have at most {maxLength} characters.',
  });

export const FIELD_NAME_TOO_LONG = (maxLength: number) =>
  i18n.translate('xpack.cases.observableTypes.fieldNameTooLong', {
    values: { maxLength },
    defaultMessage: 'A field name can have at most {maxLength} characters.',
  });

export const EXCLUDED_VALUES_LIMIT = (maxValues: number) =>
  i18n.translate('xpack.cases.observableTypes.excludedValuesLimit', {
    values: { maxValues },
    defaultMessage: 'Maximum number of {maxValues} excluded values reached.',
  });
