/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { api_detection_engine_model_rule_response_actions_ResponseActionTypesEnum as ResponseActionTypesEnum } from '@kbn/security-solution-detection-common';

export const getActionDetails = (actionTypeId: string) => {
  switch (actionTypeId) {
    case ResponseActionTypesEnum['.osquery']:
      return { logo: 'logoOsquery', name: 'Osquery' };
    case ResponseActionTypesEnum['.endpoint']:
      return { logo: 'logoSecurity', name: 'Elastic Defend' };
    // update when new responseActions are provided
    default:
      return { logo: 'logoOsquery', name: 'Osquery' };
  }
};
