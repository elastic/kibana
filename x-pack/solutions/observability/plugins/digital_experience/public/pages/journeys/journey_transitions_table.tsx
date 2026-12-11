/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBasicTable, EuiCode, type EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { JourneyNode, JourneyResult } from '../../../common/journey';
import { useFormatters } from '../../hooks/use_formatters';
import { journeyNodeLabel } from './journey_sankey';

interface Transition {
  id: string;
  step: number;
  from: JourneyNode;
  to: JourneyNode;
  sessions: number;
}

/** The moves between pages, step by step, the busiest first within a step. */
export const toTransitions = ({ nodes, links }: Pick<JourneyResult, 'nodes' | 'links'>): Transition[] => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return links
    .flatMap(({ source, target, sessions }) => {
      const from = byId.get(source);
      const to = byId.get(target);
      return from && to ? [{ id: `${source}>${target}`, step: from.step, from, to, sessions }] : [];
    })
    .sort((a, b) => a.step - b.step || b.sessions - a.sessions);
};

/** What users do after each page: where they go next, and how many leave. */
export function JourneyTransitionsTable({ journey }: { journey: JourneyResult }) {
  const { formatNumber, formatPercent } = useFormatters();
  const columns: Array<EuiBasicTableColumn<Transition>> = [
    {
      field: 'step',
      name: i18n.translate('xpack.digitalExperience.journeys.table.step', {
        defaultMessage: 'Step',
      }),
      width: '70px',
      render: (step: number) => step + 1,
    },
    {
      name: i18n.translate('xpack.digitalExperience.journeys.table.from', {
        defaultMessage: 'From',
      }),
      truncateText: true,
      render: ({ from }: Transition) => <EuiCode transparentBackground>{journeyNodeLabel(from)}</EuiCode>,
    },
    {
      name: i18n.translate('xpack.digitalExperience.journeys.table.to', {
        defaultMessage: 'Next page or exit',
      }),
      truncateText: true,
      render: ({ to }: Transition) => (
        <EuiCode transparentBackground color={to.kind === 'exit' ? 'danger' : 'subdued'}>
          {journeyNodeLabel(to)}
        </EuiCode>
      ),
    },
    {
      field: 'sessions',
      name: i18n.translate('xpack.digitalExperience.journeys.table.sessions', {
        defaultMessage: 'Sessions',
      }),
      align: 'right',
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      name: i18n.translate('xpack.digitalExperience.journeys.table.share', {
        defaultMessage: 'Of those on the page',
      }),
      align: 'right',
      render: ({ sessions, from }: Transition) => formatPercent(sessions / from.sessions),
    },
  ];

  return (
    <EuiBasicTable<Transition>
      tableCaption={i18n.translate('xpack.digitalExperience.journeys.table.caption', {
        defaultMessage: 'Moves between pages',
      })}
      items={toTransitions(journey)}
      columns={columns}
      data-test-subj="digitalExperienceJourneyTable"
    />
  );
}
