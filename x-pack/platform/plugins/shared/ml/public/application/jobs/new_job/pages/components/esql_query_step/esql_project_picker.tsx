/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { useCallback } from 'react';
import { EuiCode, EuiFormRow, EuiSpacer } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { ProjectRouting } from '@kbn/es-query';
import { MlProjectPickerPanel } from '@kbn/ml-cps';
import { getIsMlCpsEnabled } from '../../../../../services/ml_server_info';
import { useMlKibana } from '../../../../../contexts/kibana';

interface Props {
  projectRouting: string | undefined;
  /** Whether the query sets the project routing with SET, which overrides the picker. */
  isSetByQuery: boolean;
  onProjectRoutingChange: (projectRouting: string) => void;
}

/** Project scope picker for the ES|QL query step, shown when the deployment has linked projects. */
export const EsqlProjectPicker: FC<Props> = ({
  projectRouting,
  isSetByQuery,
  onProjectRoutingChange,
}) => {
  const {
    services: { cps },
  } = useMlKibana();
  const cpsManager = cps?.cpsManager;
  const totalProjectCount = cpsManager?.getTotalProjectCount() ?? 0;

  const fetchProjectsByRouting = useCallback(
    (routing?: ProjectRouting) => cpsManager?.fetchProjects(routing) ?? Promise.resolve(null),
    [cpsManager]
  );

  const defaultProjectRoutingGetter = useCallback(
    () => cpsManager?.getDefaultProjectRouting(),
    [cpsManager]
  );

  const onChange = useCallback(
    (newProjectRouting: ProjectRouting) => onProjectRoutingChange(newProjectRouting as string),
    [onProjectRoutingChange]
  );

  if (getIsMlCpsEnabled() === false || totalProjectCount <= 1) {
    return null;
  }

  return (
    <>
      <EuiFormRow
        fullWidth
        label={
          <FormattedMessage
            id="xpack.ml.newJob.wizard.esqlQueryStep.projectRoutingLabel"
            defaultMessage="Project scope"
          />
        }
        helpText={
          isSetByQuery ? (
            <FormattedMessage
              id="xpack.ml.newJob.wizard.esqlQueryStep.projectRoutingSetByQueryHelpText"
              defaultMessage="Set by the query's {set} command."
              values={{ set: <EuiCode>SET project_routing</EuiCode> }}
            />
          ) : undefined
        }
      >
        <MlProjectPickerPanel
          onProjectRoutingChange={onChange}
          fetchProjectsByRouting={fetchProjectsByRouting}
          projectRouting={projectRouting}
          defaultProjectRoutingGetter={defaultProjectRoutingGetter}
          totalProjectCount={totalProjectCount}
          disabled={isSetByQuery}
          projectRoutingValueTestSubj="mlEsqlQueryProjectRoutingValue"
        />
      </EuiFormRow>
      <EuiSpacer size="m" />
    </>
  );
};
