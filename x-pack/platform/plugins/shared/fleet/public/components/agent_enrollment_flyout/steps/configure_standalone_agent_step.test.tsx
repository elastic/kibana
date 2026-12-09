/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { createFleetTestRendererMock } from '../../../mock';
import type { K8sMode } from '../types';

import { ConfigureStandaloneAgentStep } from './configure_standalone_agent_step';

const yamlWithPlaceholder = `outputs:
  default:
    api_key: \${API_KEY}
exporters:
  elasticsearch/default:
    api_key: \${ENCODED_API_KEY}
`;

const yamlWithoutPlaceholder = `outputs:
  default:
    api_key: \${API_KEY}
`;

const StepChildren = ({ yaml, isK8s }: { yaml: string; isK8s: K8sMode }) => (
  <>
    {
      ConfigureStandaloneAgentStep({
        isK8s,
        yaml,
        downloadYaml: jest.fn(),
        apiKey: undefined,
        onCreateApiKey: jest.fn(),
        isCreatingApiKey: false,
      }).children
    }
  </>
);

describe('ConfigureStandaloneAgentStep', () => {
  const render = (yaml: string, isK8s: K8sMode) =>
    createFleetTestRendererMock().render(<StepChildren yaml={yaml} isK8s={isK8s} />);

  it('tells users to replace ENCODED_API_KEY while the placeholder is in the YAML', () => {
    const { getByText } = render(yamlWithPlaceholder, 'IS_NOT_KUBERNETES');

    expect(getByText(/takes the base64 encoded form of the key/)).toBeInTheDocument();
  });

  it('does not mention ENCODED_API_KEY when the placeholder is not in the YAML', () => {
    const { getByText, queryByText } = render(yamlWithoutPlaceholder, 'IS_NOT_KUBERNETES');

    expect(getByText(/Either use an existing API key/)).toBeInTheDocument();
    expect(queryByText(/takes the base64 encoded form of the key/)).not.toBeInTheDocument();
  });

  it('does not mention ENCODED_API_KEY in Kubernetes mode', () => {
    const { getByText, queryByText } = render(yamlWithPlaceholder, 'IS_KUBERNETES');

    expect(getByText(/Copy or download the Kubernetes manifest/)).toBeInTheDocument();
    expect(queryByText(/takes the base64 encoded form of the key/)).not.toBeInTheDocument();
  });
});
