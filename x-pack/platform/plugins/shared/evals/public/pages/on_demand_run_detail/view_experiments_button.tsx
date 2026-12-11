/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  EuiToolTip,
} from '@elastic/eui';
import type { CiRunDetail } from '../../../common/ci_runs/ci_runs';
import { toBuildResultsSearch, useAppLink } from '../../hooks/use_app_link';
import { resolveBuildExperiments } from '../on_demand_runs/build_experiments';
import { runDetailStrings } from './translations';

/**
 * Opens the experiments a build exported: this Kibana's filtered list when it has them,
 * otherwise the experiment pages in the Kibana that received the scores.
 */
export const ViewExperimentsButton: React.FC<{
  run: CiRunDetail;
  localExperimentCount: number;
}> = ({ run, localExperimentCount }) => {
  const getAppLink = useAppLink();
  const [isOpen, setIsOpen] = useState(false);
  const target = resolveBuildExperiments({ localExperimentCount, detail: run });

  if (target.kind === 'local') {
    return (
      <EuiButtonEmpty
        iconType="table"
        {...getAppLink('/', toBuildResultsSearch(run.id))}
        data-test-subj="evalsOnDemandRunViewExperiments"
      >
        {runDetailStrings.viewExperiments}
      </EuiButtonEmpty>
    );
  }

  if (target.kind === 'external') {
    return (
      <EuiButtonEmpty
        iconType="table"
        href={target.url}
        target="_blank"
        rel="noopener noreferrer"
        data-test-subj="evalsOnDemandRunViewExperiments"
      >
        {runDetailStrings.viewExperiments}
      </EuiButtonEmpty>
    );
  }

  if (target.kind === 'multiple') {
    return (
      <EuiPopover
        aria-label={runDetailStrings.viewExperiments}
        isOpen={isOpen}
        closePopover={() => setIsOpen(false)}
        panelPaddingSize="none"
        anchorPosition="downRight"
        button={
          <EuiButtonEmpty
            iconType="chevronSingleDown"
            iconSide="right"
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj="evalsOnDemandRunViewExperiments"
          >
            {runDetailStrings.viewExperiments}
          </EuiButtonEmpty>
        }
      >
        <EuiContextMenuPanel
          items={target.links.map(({ label, url }) => (
            <EuiContextMenuItem
              key={url}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              icon="external"
              onClick={() => setIsOpen(false)}
            >
              {label}
            </EuiContextMenuItem>
          ))}
        />
      </EuiPopover>
    );
  }

  return (
    <EuiToolTip content={runDetailStrings.noExperimentsYet}>
      <EuiButtonEmpty iconType="table" isDisabled data-test-subj="evalsOnDemandRunViewExperiments">
        {runDetailStrings.viewExperiments}
      </EuiButtonEmpty>
    </EuiToolTip>
  );
};
