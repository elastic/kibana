/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiFlyout, EuiProvider, getFlyoutManagerStore } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { OwnerEvidenceFlyout } from './owner_evidence_flyout';

// Kibana's Jest resolver uses EUI's test-env flyout stub, which omits session management.
jest.mock('@elastic/eui', () =>
  jest.requireActual(
    require.resolve('@elastic/eui/package.json').replace('package.json', 'lib/index.js')
  )
);

const suggestion = {
  team: 'search',
  name: 'Search',
  service: 'eis-gateway',
  evidence: {
    source: 'github',
    evidence_source: 'github',
    summary: 'CODEOWNERS lists @elastic/search',
  },
};

const renderEvidence = (mode?: 'side' | 'replace') =>
  render(
    <EuiProvider>
      <I18nProvider>
        <EuiFlyout session="start" size="m" aria-label="investigation" onClose={() => {}}>
          <div data-test-subj="investigation-parent">parent</div>
          <OwnerEvidenceFlyout
            service="eis-gateway"
            suggestions={[suggestion]}
            initialTeam="search"
            role="affected"
            canDecide={false}
            mode={mode}
            onAccept={() => {}}
            onReject={() => {}}
            onClose={() => {}}
          />
        </EuiFlyout>
      </I18nProvider>
    </EuiProvider>
  );

describe('OwnerEvidenceFlyout session', () => {
  it('opens beside the investigation by default (session inherit → child)', () => {
    renderEvidence();
    expect(screen.getByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    expect(getFlyoutManagerStore().getState().flyouts).toEqual(
      expect.arrayContaining([expect.objectContaining({ level: 'child', size: 's' })])
    );
  });

  it('mode="replace" starts a history entry instead of a side child', () => {
    renderEvidence('replace');
    expect(screen.getByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    const flyouts = getFlyoutManagerStore().getState().flyouts;
    expect(flyouts.some((flyout) => flyout.level === 'child')).toBe(false);
    expect(flyouts).toEqual(
      expect.arrayContaining([expect.objectContaining({ level: 'main', size: 's' })])
    );
  });
});
