/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { MissingVariableError } from '@kbn/search-errors';
import type { PanelMessageMapper } from './types';
import { MissingVariableIllustration } from './missing_variable_illustration';

/**
 * Explains why a panel can't load because of the variables of its ES|QL query. A variable with no
 * control is a problem with the dashboard, so it comes first; a control without a selection is
 * something the viewer can fix.
 */
export const mapMissingVariable: PanelMessageMapper = (error, context) => {
  if (!(error instanceof MissingVariableError)) return undefined;
  const { openInInspector, variables } = error;
  const { unbound, empty } = variables;

  if (unbound.length) {
    return {
      severity: 'warning',
      title: i18n.translate('presentationPanelMessage.missingControl.title', {
        defaultMessage: '{count, plural, one {Control} other {Controls}} not found',
        values: { count: unbound.length },
      }),
      body: (
        <FormattedMessage
          id="presentationPanelMessage.missingControl.body"
          defaultMessage="This panel's query uses {variableNames}, but no control provides {count, plural, one {that variable} other {those variables}} to this panel. Add {count, plural, one {a control} other {controls}} with {count, plural, one {that variable name} other {those variable names}}, or edit the query."
          values={{
            variableNames: unbound.map((name) => `?${name}`).join(', '),
            count: unbound.length,
          }}
        />
      ),
      primaryAction: context?.editAction,
      onViewDetails: openInInspector,
      'data-test-subj': 'missingControlMessage',
    };
  }

  if (empty.length) {
    return {
      severity: 'info',
      icon: <MissingVariableIllustration />,
      title: i18n.translate('presentationPanelMessage.missingControlValue.title', {
        defaultMessage: 'Waiting for {count, plural, one {a control value} other {control values}}',
        values: { count: empty.length },
      }),
      body: (
        <FormattedMessage
          id="presentationPanelMessage.missingControlValue.body"
          defaultMessage="Select a value for the {controlNames} {count, plural, one {control} other {controls}} to load this panel."
          values={{ controlNames: empty.join(', '), count: empty.length }}
        />
      ),
      onViewDetails: openInInspector,
      'data-test-subj': 'missingControlValueMessage',
    };
  }

  return undefined;
};
