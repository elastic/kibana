/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionListSchema, OsTypeArray } from '@kbn/securitysolution-io-ts-list-types';
import type { ExceptionAppliesTo } from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import type {
  ExceptionsBuilderExceptionItem,
  ExceptionsBuilderReturnExceptionItem,
} from '@kbn/securitysolution-list-utils';
import type { Moment } from 'moment';

import type { AlertClosingReason } from '../../../../../common/types';
import type { Rule } from '../../../rule_management/logic/types';

export interface State {
  appliesTo: ExceptionAppliesTo | undefined;
  exceptionItemMeta: { name: string };
  listType: ExceptionListTypeEnum;
  initialItems: ExceptionsBuilderExceptionItem[];
  exceptionItems: ExceptionsBuilderReturnExceptionItem[];
  newComment: string;
  commentErrorExists: boolean;
  addExceptionToRadioSelection: string;
  itemConditionValidationErrorExists: boolean;
  closeSingleAlert: boolean;
  bulkCloseAlerts: boolean;
  disableBulkClose: boolean;
  bulkCloseIndex: string[] | undefined;
  closeAlertsReason: AlertClosingReason | undefined;
  selectedOs: OsTypeArray | undefined;
  exceptionListsToAddTo: ExceptionListSchema[];
  selectedRulesToAddTo: Rule[];
  errorSubmitting: Error | null;
  expireTime: Moment | undefined;
  expireErrorExists: boolean;
  wildcardWarningExists: boolean;
  partialCodeSignatureWarningExists: boolean;
  malformedMatchesValueExists: boolean;
  malformedMatchesFields: string[];
}

export const initialState: State = {
  appliesTo: undefined,
  initialItems: [],
  exceptionItems: [],
  exceptionItemMeta: { name: '' },
  newComment: '',
  commentErrorExists: false,
  itemConditionValidationErrorExists: false,
  closeSingleAlert: false,
  bulkCloseAlerts: false,
  disableBulkClose: false,
  bulkCloseIndex: undefined,
  closeAlertsReason: undefined,
  selectedOs: undefined,
  exceptionListsToAddTo: [],
  addExceptionToRadioSelection: 'add_to_rule',
  selectedRulesToAddTo: [],
  listType: ExceptionListTypeEnum.RULE_DEFAULT,
  errorSubmitting: null,
  expireTime: undefined,
  expireErrorExists: false,
  wildcardWarningExists: false,
  partialCodeSignatureWarningExists: false,
  malformedMatchesValueExists: false,
  malformedMatchesFields: [],
};

export type Action =
  | {
      type: 'setAppliesTo';
      appliesTo: ExceptionAppliesTo | undefined;
    }
  | {
      type: 'setExceptionItemMeta';
      value: [string, string];
    }
  | {
      type: 'setInitialExceptionItems';
      items: ExceptionsBuilderExceptionItem[];
    }
  | {
      type: 'setExceptionItems';
      items: ExceptionsBuilderReturnExceptionItem[];
    }
  | {
      type: 'setConditionValidationErrorExists';
      errorExists: boolean;
    }
  | {
      type: 'setComment';
      comment: string;
    }
  | {
      type: 'setCommentError';
      errorExists: boolean;
    }
  | {
      type: 'setCloseSingleAlert';
      close: boolean;
    }
  | {
      type: 'setBulkCloseAlerts';
      bulkClose: boolean;
    }
  | {
      type: 'setDisableBulkCloseAlerts';
      disableBulkCloseAlerts: boolean;
    }
  | {
      type: 'setBulkCloseIndex';
      bulkCloseIndex: string[] | undefined;
    }
  | {
      type: 'setCloseAlertsReason';
      reason: AlertClosingReason | undefined;
    }
  | {
      type: 'setSelectedOsOptions';
      selectedOs: OsTypeArray | undefined;
    }
  | {
      type: 'setAddExceptionToLists';
      listsToAddTo: ExceptionListSchema[];
    }
  | {
      type: 'setListOrRuleRadioOption';
      option: string;
    }
  | {
      type: 'setSelectedRulesToAddTo';
      rules: Rule[];
    }
  | {
      type: 'setListType';
      listType: ExceptionListTypeEnum;
    }
  | {
      type: 'setErrorSubmitting';
      err: Error | null;
    }
  | {
      type: 'setExpireTime';
      expireTime: Moment | undefined;
    }
  | {
      type: 'setExpireError';
      errorExists: boolean;
    }
  | {
      type: 'setWildcardWithWrongOperator';
      warningExists: boolean;
    }
  | {
      type: 'setPartialCodeSignature';
      warningExists: boolean;
    }
  | {
      type: 'setMalformedMatchesValue';
      fields: string[];
    };

/** The actions that set one option of the item, kept apart from the main reducer to bound its complexity. */
const reduceItemOptions = (state: State, action: Action): State => {
  switch (action.type) {
    case 'setAppliesTo': {
      const { appliesTo } = action;

      return {
        ...state,
        appliesTo,
      };
    }
    case 'setListType': {
      const { listType } = action;

      return {
        ...state,
        listType,
      };
    }
    default:
      return state;
  }
};

export const createExceptionItemsReducer =
  () =>
  (state: State, action: Action): State => {
    switch (action.type) {
      case 'setExceptionItemMeta': {
        const { value } = action;

        return {
          ...state,
          exceptionItemMeta: {
            ...state.exceptionItemMeta,
            [value[0]]: value[1],
          },
        };
      }
      case 'setInitialExceptionItems': {
        const { items } = action;

        return {
          ...state,
          initialItems: items,
        };
      }
      case 'setExceptionItems': {
        const { items } = action;

        return {
          ...state,
          exceptionItems: items,
        };
      }
      case 'setConditionValidationErrorExists': {
        const { errorExists } = action;

        return {
          ...state,
          itemConditionValidationErrorExists: errorExists,
        };
      }
      case 'setWildcardWithWrongOperator': {
        const { warningExists } = action;
        return {
          ...state,
          wildcardWarningExists: warningExists,
        };
      }
      case 'setPartialCodeSignature': {
        const { warningExists } = action;
        return {
          ...state,
          partialCodeSignatureWarningExists: warningExists,
        };
      }
      case 'setMalformedMatchesValue': {
        const { fields } = action;
        return {
          ...state,
          malformedMatchesValueExists: fields.length > 0,
          malformedMatchesFields: fields,
        };
      }
      case 'setComment': {
        const { comment } = action;

        return {
          ...state,
          newComment: comment,
        };
      }
      case 'setCommentError': {
        const { errorExists } = action;

        return {
          ...state,
          commentErrorExists: errorExists,
        };
      }
      case 'setCloseSingleAlert': {
        const { close } = action;

        return {
          ...state,
          closeSingleAlert: close,
        };
      }
      case 'setBulkCloseAlerts': {
        const { bulkClose } = action;

        return {
          ...state,
          bulkCloseAlerts: bulkClose,
        };
      }
      case 'setBulkCloseIndex': {
        const { bulkCloseIndex } = action;

        return {
          ...state,
          bulkCloseIndex,
        };
      }
      case 'setCloseAlertsReason': {
        const { reason } = action;

        return {
          ...state,
          closeAlertsReason: reason,
        };
      }
      case 'setSelectedOsOptions': {
        const { selectedOs } = action;

        return {
          ...state,
          selectedOs,
        };
      }
      case 'setAddExceptionToLists': {
        const { listsToAddTo } = action;

        return {
          ...state,
          exceptionListsToAddTo: listsToAddTo,
        };
      }
      case 'setListOrRuleRadioOption': {
        const { option } = action;

        return {
          ...state,
          addExceptionToRadioSelection: option,
          listType:
            option === 'add_to_lists'
              ? ExceptionListTypeEnum.DETECTION
              : ExceptionListTypeEnum.RULE_DEFAULT,
          selectedRulesToAddTo: option === 'add_to_lists' ? [] : state.selectedRulesToAddTo,
        };
      }
      case 'setSelectedRulesToAddTo': {
        const { rules } = action;

        return {
          ...state,
          selectedRulesToAddTo: rules,
        };
      }
      case 'setDisableBulkCloseAlerts': {
        const { disableBulkCloseAlerts } = action;

        return {
          ...state,
          disableBulkClose: disableBulkCloseAlerts,
        };
      }
      case 'setErrorSubmitting': {
        const { err } = action;

        return {
          ...state,
          errorSubmitting: err,
        };
      }
      case 'setExpireTime': {
        const { expireTime } = action;

        return {
          ...state,
          expireTime,
        };
      }
      case 'setExpireError': {
        const { errorExists } = action;

        return {
          ...state,
          expireErrorExists: errorExists,
        };
      }
      default:
        return reduceItemOptions(state, action);
    }
  };
