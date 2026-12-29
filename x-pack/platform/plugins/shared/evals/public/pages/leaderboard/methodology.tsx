/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBasicTable,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import * as i18n from './methodology_translations';

interface ExampleRow {
  evaluator: string;
  modelA: string;
  modelB: string;
  modelC: string;
}

const EXAMPLE_ROWS: ExampleRow[] = [
  { evaluator: 'evaluator_1', modelA: '0.80', modelB: '0.70', modelC: '0.60' },
  { evaluator: 'evaluator_2', modelA: '0.90', modelB: '0.95', modelC: '0.90' },
  {
    evaluator: i18n.EXAMPLE_OVERALL_ROW,
    modelA: '63%',
    modelB: '75%',
    modelC: '13%',
  },
];

const EXAMPLE_COLUMNS: Array<EuiBasicTableColumn<ExampleRow>> = [
  { field: 'evaluator', name: i18n.EXAMPLE_EVALUATOR_COLUMN },
  { field: 'modelA', name: i18n.getExampleModel('A'), align: 'right' },
  { field: 'modelB', name: i18n.getExampleModel('B'), align: 'right' },
  { field: 'modelC', name: i18n.getExampleModel('C'), align: 'right' },
];

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <>
    <EuiTitle size="xs">
      <h3>{title}</h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    <EuiText size="s">{children}</EuiText>
    <EuiSpacer size="l" />
  </>
);

export const LeaderboardMethodology: React.FC = () => (
  <EuiPanel
    hasBorder
    paddingSize="l"
    css={{ maxWidth: 880 }}
    data-test-subj="evalsLeaderboardMethodology"
  >
    <Section title={i18n.WHAT_TITLE}>
      <p>{i18n.WHAT_BODY}</p>
    </Section>

    <Section title={i18n.SCORE_TITLE}>
      <ol>
        <li>{i18n.SCORE_STEP_EXAMPLE}</li>
        <li>{i18n.SCORE_STEP_EVALUATOR}</li>
        <li>{i18n.SCORE_STEP_WINS}</li>
        <li>{i18n.SCORE_STEP_OVERALL}</li>
      </ol>
      <p>{i18n.EXAMPLE_INTRO}</p>
    </Section>
    <EuiBasicTable
      tableCaption={i18n.EXAMPLE_CAPTION}
      items={EXAMPLE_ROWS}
      columns={EXAMPLE_COLUMNS}
      compressed
      css={{ maxWidth: 560 }}
    />
    <EuiSpacer size="s" />
    <EuiText size="s">
      <p>{i18n.EXAMPLE_EXPLANATION}</p>
    </EuiText>
    <EuiSpacer size="l" />

    <Section title={i18n.TIERS_TITLE}>
      <p>{i18n.TIERS_BODY}</p>
    </Section>

    <Section title={i18n.CERTAINTY_TITLE}>
      <p>{i18n.CERTAINTY_INTRO}</p>
      <ul>
        <li>{i18n.CERTAINTY_EXAMPLES}</li>
        <li>{i18n.CERTAINTY_RUNS}</li>
      </ul>
      <p>{i18n.CERTAINTY_ENOUGH}</p>
      <p>{i18n.CERTAINTY_SWAP}</p>
    </Section>

    <Section title={i18n.FAIR_TITLE}>
      <ul>
        <li>{i18n.FAIR_RUNS}</li>
        <li>{i18n.FAIR_SHARED}</li>
        <li>{i18n.FAIR_COVERAGE}</li>
        <li>{i18n.FAIR_FAILED}</li>
        <li>{i18n.FAIR_WEIGHTS}</li>
      </ul>
    </Section>

    <Section title={i18n.EVALUATORS_TITLE}>
      <p>{i18n.EVALUATORS_BODY}</p>
    </Section>
  </EuiPanel>
);
