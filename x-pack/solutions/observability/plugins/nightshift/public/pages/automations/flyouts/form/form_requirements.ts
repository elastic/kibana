/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AutomationRequirement } from '../../connections/types';
import { isSlackTrigger, type AutomationFormValues } from './automation_form_values';

export const getFormRequirements = ({
  trigger,
  slackAction,
}: Pick<AutomationFormValues, 'trigger' | 'slackAction'>): AutomationRequirement[] =>
  (trigger && isSlackTrigger(trigger)) || slackAction ? ['slack'] : [];
