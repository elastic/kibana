/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useFormData } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { EuiSpacer } from '@elastic/eui';
import { get } from 'lodash';
import { useIsExperimentalFeatureEnabled } from '../../../common/hooks/use_experimental_features';
import { RunscriptConfig } from './runscript_config';
import { OverwriteField } from './overwrite_process_field';
import { FieldNameField } from './field_name';
import { KillDescendantsField } from './kill_descendants_field';

interface AdditionalConfigFieldProps {
  basePath: string;
  /** The selected command. Not read from the form data by path, see `ActionTypeField`. */
  command: string;
  disabled: boolean;
  readDefaultValueOnForm: boolean;
}

export const ConfigFieldsComponent = ({
  basePath,
  command,
  disabled,
  readDefaultValueOnForm,
}: AdditionalConfigFieldProps) => {
  const overWritePath = `${basePath}.config.overwrite`;
  const [data] = useFormData({ watch: [overWritePath] });
  const currentOverwrite = get(data, overWritePath);
  const isAutomatedRunScriptEnabled = useIsExperimentalFeatureEnabled(
    'responseActionsEndpointAutomatedRunScript'
  );
  const isKillProcessDescendantsEnabled = useIsExperimentalFeatureEnabled(
    'responseActionsEndpointKillProcessDescendants'
  );

  if (command === 'kill-process' || command === 'suspend-process') {
    return (
      <>
        <EuiSpacer />
        <OverwriteField
          path={overWritePath}
          disabled={disabled}
          readDefaultValueOnForm={readDefaultValueOnForm}
        />
        <EuiSpacer />
        <FieldNameField
          basePath={basePath}
          path={`${basePath}.config.field`}
          disabled={disabled}
          readDefaultValueOnForm={readDefaultValueOnForm}
          isRequired={!currentOverwrite}
        />
        {command === 'kill-process' && isKillProcessDescendantsEnabled && (
          <>
            <EuiSpacer />
            <KillDescendantsField
              path={`${basePath}.config.kill_descendants`}
              disabled={disabled}
              readDefaultValueOnForm={readDefaultValueOnForm}
            />
          </>
        )}
        <EuiSpacer />
      </>
    );
  }

  if (command === 'runscript' && isAutomatedRunScriptEnabled) {
    return (
      <RunscriptConfig
        basePath={basePath}
        disabled={disabled}
        readDefaultValueOnForm={readDefaultValueOnForm}
      />
    );
  }

  return null;
};

export const ConfigFields = React.memo(ConfigFieldsComponent);
