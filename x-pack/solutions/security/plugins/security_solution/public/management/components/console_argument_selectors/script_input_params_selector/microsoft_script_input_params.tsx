/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { i18n } from '@kbn/i18n';

import type { ResponseActionScript } from '@kbn/security-solution-endpoint-common';
import { ScriptHelpContent } from './shared/script_help_content';
import type { MicrosoftDefenderEndpointRunScriptActionParameters } from '../../endpoint_responder/command_render_components/run_script_action';
import type { TextareaInputArgumentProps } from '../textarea_input_argument';
import { TextareaInputArgument } from '../textarea_input_argument';

export const MicrosoftScriptInputParams = memo<
  TextareaInputArgumentProps<
    MicrosoftDefenderEndpointRunScriptActionParameters,
    { ScriptName: { selectedOption: ResponseActionScript } }
  >
>((props) => {
  const args = props.command.args;

  const scriptName = useMemo(() => {
    if (args.hasArg('ScriptName')) {
      return args.args.ScriptName[0];
    }

    return '';
  }, [args]);

  const scriptHelp = useMemo(() => {
    if (args.hasArg('ScriptName')) {
      return props.command.argState?.ScriptName?.at(0)?.store?.selectedOption?.description;
    }

    return '';
  }, [args, props.command.argState?.ScriptName]);

  const customizedProps: Pick<
    TextareaInputArgumentProps,
    | 'helpContent'
    | 'openLabel'
    | 'noInputEnteredMessage'
    | 'textareaLabel'
    | 'textareaPlaceholderLabel'
  > = useMemo(() => {
    return {
      helpContent: scriptHelp ? <ScriptHelpContent description={scriptHelp} /> : undefined,

      textareaLabel: i18n.translate(
        'xpack.securitySolution.microsoftScriptInputParams.textareaLabel',
        { defaultMessage: 'Script arguments' }
      ),
      textareaPlaceholderLabel: i18n.translate(
        'xpack.securitySolution.microsoftScriptInputParams.textareaPlaceholderLabel',
        {
          defaultMessage: 'Enter command line arguments for {scriptName}',
          values: {
            scriptName:
              scriptName ||
              i18n.translate('xpack.securitySolution.microsoftScriptInputParams.script', {
                defaultMessage: 'script',
              }),
          },
        }
      ),
    };
  }, [scriptHelp, scriptName]);

  return <TextareaInputArgument {...props} {...customizedProps} />;
});
MicrosoftScriptInputParams.displayName = 'MicrosoftScriptInputParams';
