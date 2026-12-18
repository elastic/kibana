/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { THREAT_FRAMEWORK_NAME } from '@kbn/security-mitre-attack-common';
import { TestProviders } from '../../../../common/mock';
import { MitreAttack } from './mitre_attack';
import { MITRE_ATTACK_DETAILS_TEST_ID, MITRE_ATTACK_TITLE_TEST_ID } from './test_ids';

jest.mock('../../../../common/hooks/use_experimental_features', () => ({
  useIsExperimentalFeatureEnabled: jest.fn().mockReturnValue(false),
}));

jest.mock('../../../../common/hooks/mitre/use_mitre_configuration', () => ({
  useMitreConfiguration: jest.fn().mockReturnValue({
    tactics: [],
    techniques: [],
    subtechniques: [],
    frameworkVersion: undefined,
    isLoading: false,
    isError: false,
  }),
}));

const createMockHit = (flattened: DataTableRecord['flattened']): DataTableRecord =>
  ({
    id: '1',
    raw: {},
    flattened,
    isAnchor: false,
  }) as DataTableRecord;

const renderMitreAttack = (hit: DataTableRecord) =>
  render(
    <TestProviders>
      <MitreAttack hit={hit} />
    </TestProviders>
  );

describe('<MitreAttack />', () => {
  it('should render mitre attack information (in array form)', () => {
    const hit = createMockHit({
      'kibana.alert.rule.parameters': [
        {
          threat: [
            {
              framework: 'MITRE ATT&CK',
              tactic: {
                id: '123',
                reference: 'https://attack.mitre.org/tactics/123',
                name: 'Tactic',
              },
              technique: [
                {
                  id: '456',
                  reference: 'https://attack.mitre.org/techniques/456',
                  name: 'Technique',
                },
              ],
            },
          ],
        },
      ],
    });

    const { getByTestId } = renderMitreAttack(hit);

    expect(getByTestId(MITRE_ATTACK_TITLE_TEST_ID)).toHaveTextContent('Threat mappings');
    expect(getByTestId(MITRE_ATTACK_DETAILS_TEST_ID)).toBeInTheDocument();
  });

  it('should render a titled group for each framework of a mixed-framework rule', () => {
    const entry = (framework: string, id: string) => ({
      framework,
      tactic: { id, reference: `https://example.com/${id}`, name: 'Tactic' },
      technique: [],
    });
    const hit = createMockHit({
      'kibana.alert.rule.parameters': [
        { threat: [entry('MITRE ATLAS', 'AML.TA0000'), entry('MITRE ATT&CK', 'TA0001')] },
      ],
    });

    const { getAllByTestId } = renderMitreAttack(hit);

    expect(getAllByTestId('threatFrameworkGroupTitle').map((title) => title.textContent)).toEqual([
      'MITRE ATT&CK®',
      'MITRE ATLAS™',
    ]);
  });

  it('should render ICS threat mappings as a known framework group', () => {
    const entry = (framework: string, id: string) => ({
      framework,
      tactic: { id, reference: `https://example.com/${id}`, name: 'Tactic' },
      technique: [],
    });
    const hit = createMockHit({
      'kibana.alert.rule.parameters': [
        { threat: [entry(THREAT_FRAMEWORK_NAME.ics, 'TA0108'), entry('MITRE ATT&CK', 'TA0001')] },
      ],
    });

    const { getAllByTestId, queryByTestId } = renderMitreAttack(hit);

    expect(getAllByTestId('threatFrameworkGroupTitle').map((title) => title.textContent)).toEqual([
      'MITRE ATT&CK®',
      'MITRE ATT&CK® for ICS',
    ]);
    expect(queryByTestId('threatUnknownFrameworkWarning')).not.toBeInTheDocument();
  });

  it('should render mitre attack information (in object form)', () => {
    const hit = createMockHit({
      'kibana.alert.rule.parameters': [
        {
          threat: {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: '123',
              reference: 'https://attack.mitre.org/tactics/123',
              name: 'Tactic',
            },
            technique: [
              {
                id: '456',
                reference: 'https://attack.mitre.org/techniques/456',
                name: 'Technique',
              },
            ],
          },
        },
      ],
    });

    const { getByTestId } = renderMitreAttack(hit);

    expect(getByTestId(MITRE_ATTACK_TITLE_TEST_ID)).toBeInTheDocument();
    expect(getByTestId(MITRE_ATTACK_DETAILS_TEST_ID)).toBeInTheDocument();
  });

  it('should render mitre attack information from JSON string (timeline data)', () => {
    const hit = createMockHit({
      'kibana.alert.rule.parameters': JSON.stringify({
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: '123',
              reference: 'https://attack.mitre.org/tactics/123',
              name: 'Tactic',
            },
            technique: [
              {
                id: '456',
                reference: 'https://attack.mitre.org/techniques/456',
                name: 'Technique',
              },
            ],
          },
        ],
      }),
    });

    const { getByTestId } = renderMitreAttack(hit);

    expect(getByTestId(MITRE_ATTACK_TITLE_TEST_ID)).toBeInTheDocument();
    expect(getByTestId(MITRE_ATTACK_DETAILS_TEST_ID)).toBeInTheDocument();
  });

  it('should render empty component if missing mitre attack value', () => {
    const hit = createMockHit({
      some_field: 'some_value',
    });

    const { container } = renderMitreAttack(hit);

    expect(container).toBeEmptyDOMElement();
  });

  it('should still render when technique contains a null hole', () => {
    const hit = createMockHit({
      'kibana.alert.rule.parameters': [
        {
          threat: [
            {
              framework: 'MITRE ATT&CK',
              tactic: {
                id: 'TA0009',
                name: 'Collection',
                reference: 'https://attack.mitre.org/tactics/TA0009',
              },
              technique: [null],
            },
          ],
        },
      ],
    });

    const { getByTestId } = renderMitreAttack(hit);

    expect(getByTestId(MITRE_ATTACK_TITLE_TEST_ID)).toBeInTheDocument();
    expect(getByTestId(MITRE_ATTACK_DETAILS_TEST_ID)).toBeInTheDocument();
  });
});
