/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { Commands } from './commands';
import { DemoCards } from './demo_cards';
import type { ReferenceAppDemo } from '../reference_app_demos';

interface SelectUseCaseProps {
  selectedDemo: ReferenceAppDemo;
  onSelect: (demo: ReferenceAppDemo) => void;
  telemetryPrefix: string;
}

export const SelectUseCase = ({ selectedDemo, onSelect, telemetryPrefix }: SelectUseCaseProps) => (
  <>
    <EuiText size="s" grow={false}>
      <p>
        {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.pickDemoDescription', {
          defaultMessage:
            'Each demo has its own folder in search-reference. Setup downloads a 24 MB dataset, shows what it will embed, and waits for you to press Enter. Embedding the data may incur inference costs.',
        })}
      </p>
    </EuiText>
    <EuiSpacer size="m" />
    <DemoCards selectedId={selectedDemo.id} onSelect={onSelect} telemetryPrefix={telemetryPrefix} />
    <EuiSpacer size="xl" />
    <Commands
      description={selectedDemo.setupDescription}
      testSubj="elasticsearchHomeReferenceAppSetupCommands"
    >
      {[`cd ${selectedDemo.directory}`, 'npm install', 'npm run setup', 'npm run dev'].join('\n')}
    </Commands>
  </>
);
