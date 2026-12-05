/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiCode } from '@elastic/eui';
import { DemoPanel } from '../blocks/demo_panel';
import { formatKeys } from '../utils/format_keys';
import { FiredLog, useFiredLog } from '../blocks/fired_log';
import { useHotkey } from '../hooks/use_hotkey';

const LEADER_KEYS = ['G', 'H'] as const;
const CHORD_SEQUENCE_KEYS = ['Mod+Shift+K', 'Mod+Shift+C'] as const;

export const SequencesPanel = () => {
  const { entries, log } = useFiredLog();

  useHotkey({
    id: 'hotkeysExamples:goHome',
    keys: [...LEADER_KEYS],
    label: 'Go home',
    description: 'A sequence of two single keys',
    group: 'Sequences',
    handler: () => log('G then H: "go home"'),
  });

  useHotkey({
    id: 'hotkeysExamples:commentLine',
    keys: [...CHORD_SEQUENCE_KEYS],
    label: 'Comment the line',
    description: 'A sequence of two chords',
    group: 'Sequences',
    handler: () => log('Mod+Shift+K then Mod+Shift+C: "comment the line"'),
  });

  return (
    <DemoPanel
      title="Sequences"
      data-test-subj="hotkeysExamplesSequences"
      description={
        <>
          <p>
            The hotkeys service supports sequencing, i.e an input sequence of keys that are pressed
            in order.
          </p>
          <p>
            This is configured by passing an array to <EuiCode>keys</EuiCode> for a sequence: the
            user presses each step in turn, and it starts over after a second without a key press.
            Try <EuiCode>{formatKeys([...LEADER_KEYS])}</EuiCode> and{' '}
            <EuiCode>{formatKeys([...CHORD_SEQUENCE_KEYS])}</EuiCode>.
          </p>
          <p>
            A sequence of plain keys is a character-key shortcut that listens on the whole page. To
            follow WCAG 2.1.4 the service keeps it editable, so users can turn it off or remap it,
            and reports it with <EuiCode>characterKey: true</EuiCode>. Look for the badge in the
            registry below. The chord sequence has no such badge, because every step uses{' '}
            <EuiCode>Mod</EuiCode>.
          </p>
        </>
      }
    >
      <FiredLog entries={entries} />
    </DemoPanel>
  );
};
