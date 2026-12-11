/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import ReactDOM from 'react-dom';
import { EuiButton, EuiCode, EuiPageTemplate, EuiText } from '@elastic/eui';
import type { AppMountParameters, CoreStart } from '@kbn/core/public';
import type { AddIntegrationModalSelection, FleetStart } from '@kbn/fleet-plugin/public';

const HostApp = ({ fleet }: { fleet: FleetStart }) => {
  const { useIsEnabled, Component: AddIntegrationModal } = fleet.addIntegrationModal;
  const isEnabled = useIsEnabled();
  const [isOpen, setIsOpen] = useState(false);
  const [selection, setSelection] = useState<AddIntegrationModalSelection>();
  const [closeCount, setCloseCount] = useState(0);

  return (
    <EuiPageTemplate>
      <EuiPageTemplate.Section>
        {isEnabled && (
          <EuiButton data-test-subj="hostOpenAddIntegration" onClick={() => setIsOpen(true)}>
            Add integration
          </EuiButton>
        )}
        <EuiText>
          <p>
            Selection:{' '}
            <EuiCode data-test-subj="hostSelection">{JSON.stringify(selection ?? null)}</EuiCode>
          </p>
          <p>
            Closed: <EuiCode data-test-subj="hostCloseCount">{closeCount}</EuiCode>
          </p>
        </EuiText>
        {isOpen && (
          <AddIntegrationModal
            onSelect={(selected) => {
              setSelection(selected);
              setIsOpen(false);
            }}
            onClose={() => {
              setCloseCount((count) => count + 1);
              setIsOpen(false);
            }}
          />
        )}
      </EuiPageTemplate.Section>
    </EuiPageTemplate>
  );
};

export const renderApp = (core: CoreStart, fleet: FleetStart, { element }: AppMountParameters) => {
  ReactDOM.render(core.rendering.addContext(<HostApp fleet={fleet} />), element);

  return () => ReactDOM.unmountComponentAtNode(element);
};
