/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiIcon, EuiScreenReaderOnly, useEuiTheme } from '@elastic/eui';
import {
  getJourneyKindColor,
  type JourneyKind,
} from '../../components/journey_chart/journey_colors';
import type { JourneyNodeDescription } from './to_journey_chart';

/** Kinds of nodes that are no step, whose name alone says what they are. */
const NAMED_KINDS: ReadonlySet<JourneyKind> = new Set(['exit', 'entry', 'continues', 'cutOff']);

/** A step as a chip: its name, after a dot of the color the chart gives its kind. */
export function JourneyStepChip({
  description,
  'data-test-subj': dataTestSubj = 'digitalExperienceJourneysInsightStep',
}: {
  description: JourneyNodeDescription;
  'data-test-subj'?: string;
}) {
  const theme = useEuiTheme();
  const { kind, name, kindLabel } = description;
  const isNamed = NAMED_KINDS.has(kind);
  return (
    <EuiBadge
      color="hollow"
      title={isNamed ? name : `${kindLabel}: ${name}`}
      css={{ maxWidth: 280 }}
      data-test-subj={dataTestSubj}
    >
      <EuiIcon
        type="dot"
        size="s"
        color={getJourneyKindColor(kind, theme)}
        css={{ marginRight: theme.euiTheme.size.xs }}
        aria-hidden={true}
      />
      {!isNamed && (
        <EuiScreenReaderOnly>
          <span>{`${kindLabel}: `}</span>
        </EuiScreenReaderOnly>
      )}
      {name}
    </EuiBadge>
  );
}
