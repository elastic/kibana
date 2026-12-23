/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EnabledFeatures } from '@kbn/spaces-plugin/public/management/components/enabled_features';
import {
  ResponseActionTypes,
  ResponseActionTypesEnum,
} from '../../../common/api/detection_engine/model/rule_response_actions';

/**
 * Prototype-only response action type. It lives in the UI only: it is not part of the rule
 * response actions API schema yet, so rules using it can't be saved.
 */
export const DETONATE_RESPONSE_ACTION_TYPE_ID = '.detonate' as const;

export interface ResponseActionType {
  id: ResponseActionTypes | typeof DETONATE_RESPONSE_ACTION_TYPE_ID;
  name: string;
  iconClass: string;
  disabled?: boolean;
}

interface EnabledFeatures {
  endpoint: boolean;
}

export const getSupportedResponseActions = (
  actionTypes: ResponseActionType[],
  userPermissions: EnabledFeatures
): ResponseActionType[] =>
  actionTypes.reduce((acc: ResponseActionType[], actionType) => {
    const isEndpointAction = actionType.id === ResponseActionTypesEnum['.endpoint'];
    if (
      actionType.id === DETONATE_RESPONSE_ACTION_TYPE_ID ||
      ResponseActionTypes.options.includes(actionType.id)
    )
      return [
        ...acc,
        { ...actionType, disabled: isEndpointAction ? !userPermissions.endpoint : undefined },
      ];
    return acc;
  }, []);

export const responseActionTypes: ResponseActionType[] = [
  {
    id: ResponseActionTypesEnum['.osquery'],
    name: 'Osquery',
    iconClass: 'logoOsquery',
  },
  {
    id: ResponseActionTypesEnum['.endpoint'],
    name: 'Elastic Defend',
    iconClass: 'logoSecurity',
  },
  {
    id: DETONATE_RESPONSE_ACTION_TYPE_ID,
    name: 'Detonate',
    iconClass: 'bug',
  },
];
