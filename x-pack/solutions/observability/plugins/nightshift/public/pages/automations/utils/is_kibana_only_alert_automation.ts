/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Automation } from '../../../data/automations/use_automations';

export const isKibanaOnlyAlertAutomation = ({
  trigger,
  completions,
}: Pick<Automation, 'trigger' | 'completions'>): boolean =>
  completions.length === 0 && trigger.rows.some(({ kind }) => kind === 'alert');
