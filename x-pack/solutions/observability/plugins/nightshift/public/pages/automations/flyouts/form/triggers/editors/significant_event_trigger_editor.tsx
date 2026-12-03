/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer, EuiText } from '@elastic/eui';
import { SEVERITY_OPTIONS } from '@kbn/significant-events-schema';
import type { TriggerFormValues } from '../../automation_form_values';
import { Sentence, SentenceIcon } from '../pills/sentence';
import { alertSeverityLabels, significantEventTriggerLabels } from '../translations';
import { AlertSeverityPicker } from './alert_severity_picker';

export const SignificantEventTriggerEditor = ({
  trigger,
  onChange,
  readOnly,
}: {
  trigger: Extract<TriggerFormValues, { kind: 'significant_event' }>;
  onChange: (trigger: TriggerFormValues) => void;
  readOnly: boolean;
}) => (
  <>
    <Sentence>
      <SentenceIcon type="logoElastic" />
      <EuiText size="s">
        <strong>{significantEventTriggerLabels.whenRaised}</strong>
      </EuiText>
      <EuiText size="s">{alertSeverityLabels.withSeverity}</EuiText>
      <AlertSeverityPicker
        values={trigger.severities}
        supportedValues={SEVERITY_OPTIONS}
        ariaLabel={significantEventTriggerLabels.severity}
        onChange={(severities) => onChange({ ...trigger, severities })}
        readOnly={readOnly}
      />
    </Sentence>
    {!readOnly && (
      <>
        <EuiSpacer size="s" />
        <EuiText size="xs" color="subdued">
          {significantEventTriggerLabels.severityHelp}
        </EuiText>
      </>
    )}
  </>
);
