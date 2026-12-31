/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useState } from 'react';
import { EuiComboBox, EuiFormRow, EuiSpacer, EuiSwitch, type EuiComboBoxOptionOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HttpSetup } from '@kbn/core-http-browser';
import { authTypeRunsOnAgent } from '@kbn/connector-specs';
import {
  UseField,
  useFormData,
  type FieldHook,
} from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import type { ConnectorValidationFunc } from '../types/action_types';

const AGENT_POLICY_ID_PATH = 'config.agentPolicyId';
const AUTH_TYPE_PATH = 'secrets.authType';

interface AgentPolicy {
  id: string;
  name: string;
}

const SELECT_POLICY_ERROR = i18n.translate('alertsUIShared.agentPolicyField.selectPolicyError', {
  defaultMessage: 'Select an agent policy, or turn off Run through Elastic Agent.',
});

const useAgentPolicies = (http: HttpSetup, enabled: boolean) => {
  const [policies, setPolicies] = useState<AgentPolicy[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    http
      .get<{ items: AgentPolicy[] }>('/api/fleet/agent_policies', {
        query: { perPage: 100, sortField: 'name', sortOrder: 'asc', noAgentCount: true },
      })
      .then(({ items }) => {
        if (!cancelled) {
          setPolicies(items.map(({ id, name }) => ({ id, name })));
        }
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setError(e.message);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [http, enabled]);

  return { policies, isLoading, error };
};

const AgentPolicyPicker = ({
  field,
  http,
  readOnly,
  authTypeSupported,
  registerPreSubmitValidator,
}: {
  field: FieldHook<string>;
  http: HttpSetup;
  readOnly?: boolean;
  authTypeSupported: boolean;
  registerPreSubmitValidator: (validator: ConnectorValidationFunc) => void;
}) => {
  const [runsOnAgent, setRunsOnAgent] = useState(Boolean(field.value));
  const { policies, isLoading, error } = useAgentPolicies(http, runsOnAgent);
  const [showSelectError, setShowSelectError] = useState(false);

  useEffect(() => {
    if (field.value) {
      setRunsOnAgent(true);
    }
  }, [field.value]);

  useEffect(() => {
    if (!authTypeSupported && runsOnAgent) {
      setRunsOnAgent(false);
      field.setValue('');
    }
  }, [authTypeSupported, runsOnAgent, field]);

  useEffect(() => {
    registerPreSubmitValidator(async () => {
      if (runsOnAgent && !field.value) {
        setShowSelectError(true);
        return { message: SELECT_POLICY_ERROR };
      }
    });
  }, [registerPreSubmitValidator, runsOnAgent, field.value]);

  const options = useMemo<Array<EuiComboBoxOptionOption<string>>>(
    () => policies.map(({ id, name }) => ({ label: name, value: id })),
    [policies]
  );
  const selected = useMemo(() => {
    if (!field.value) {
      return [];
    }
    const match = options.find(({ value }) => value === field.value);
    return [match ?? { label: field.value, value: field.value }];
  }, [field.value, options]);

  if (!authTypeSupported) {
    return null;
  }

  const fieldError = (showSelectError && !field.value ? SELECT_POLICY_ERROR : undefined) ?? error;

  return (
    <>
      <EuiSpacer size="m" />
      <EuiFormRow
        fullWidth
        helpText={i18n.translate('alertsUIShared.agentPolicyField.switchHelpText', {
          defaultMessage:
            'Send requests from an Elastic Agent inside your network instead of from Kibana. The credentials are stored in Fleet and applied by the agent. Anyone who can run this connector can reach the API through your network. Requires the "All" privilege for Agent policies and Integrations.',
        })}
      >
        <EuiSwitch
          label={i18n.translate('alertsUIShared.agentPolicyField.switchLabel', {
            defaultMessage: 'Run through Elastic Agent',
          })}
          checked={runsOnAgent}
          disabled={readOnly}
          onChange={(e) => {
            setRunsOnAgent(e.target.checked);
            setShowSelectError(false);
            if (!e.target.checked) {
              field.setValue('');
            }
          }}
          data-test-subj="connectorRunsOnAgentSwitch"
        />
      </EuiFormRow>
      {runsOnAgent && (
        <EuiFormRow
          fullWidth
          label={i18n.translate('alertsUIShared.agentPolicyField.policyLabel', {
            defaultMessage: 'Agent policy',
          })}
          helpText={i18n.translate('alertsUIShared.agentPolicyField.policyHelpText', {
            defaultMessage: 'An online agent in this policy runs each request.',
          })}
          isInvalid={Boolean(fieldError)}
          error={fieldError}
        >
          <EuiComboBox
            fullWidth
            singleSelection={{ asPlainText: true }}
            isLoading={isLoading}
            isDisabled={readOnly}
            isInvalid={Boolean(fieldError)}
            options={options}
            selectedOptions={selected}
            onChange={([option]) => field.setValue(option?.value ?? '')}
            placeholder={i18n.translate('alertsUIShared.agentPolicyField.policyPlaceholder', {
              defaultMessage: 'Select an agent policy',
            })}
            data-test-subj="connectorAgentPolicySelect"
          />
        </EuiFormRow>
      )}
    </>
  );
};

/**
 * Lets a spec connector run through Elastic Agent. Shown only while the selected
 * auth type is one the agent can apply itself.
 */
export const AgentPolicyField = ({
  http,
  readOnly,
  registerPreSubmitValidator,
}: {
  http: HttpSetup;
  readOnly?: boolean;
  registerPreSubmitValidator: (validator: ConnectorValidationFunc) => void;
}) => {
  const [formData] = useFormData({ watch: [AUTH_TYPE_PATH] });
  const authType = (formData as { secrets?: { authType?: string } }).secrets?.authType ?? 'none';

  return (
    <UseField<string>
      path={AGENT_POLICY_ID_PATH}
      config={{ defaultValue: '' }}
      component={AgentPolicyPicker}
      componentProps={{
        http,
        readOnly,
        registerPreSubmitValidator,
        authTypeSupported: authTypeRunsOnAgent(authType),
      }}
    />
  );
};
