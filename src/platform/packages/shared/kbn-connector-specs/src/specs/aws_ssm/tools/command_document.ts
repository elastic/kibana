/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { documentNameOrArnSchema, documentVersionSchema } from './shared';

const COMMENT_MAX_LENGTH = 100;
const TIMEOUT_SECONDS_MIN = 30;
const TIMEOUT_SECONDS_MAX = 2592000;
// SSM documents no limits for document parameters; these only guard against unbounded input.
const COMMAND_PARAMETER_NAME_MAX_LENGTH = 255;
const COMMAND_PARAMETERS_MAX = 50;
const COMMAND_PARAMETER_VALUES_MAX = 100;
const COMMAND_PARAMETER_VALUE_MAX_LENGTH = 65536;

/** The SendCommand inputs that say what to run, shared by the actions that send a command. */
export const commandDocumentShape = () => ({
  documentName: documentNameOrArnSchema().describe(
    'The SSM document to run. Use "AWS-RunShellScript" for shell commands on Linux and macOS nodes, or "AWS-RunPowerShellScript" for PowerShell on Windows nodes. Other AWS-owned or custom document names, and document ARNs shared from another account, also work.'
  ),
  parameters: z
    .record(
      z.string().min(1).max(COMMAND_PARAMETER_NAME_MAX_LENGTH),
      z.array(z.string().max(COMMAND_PARAMETER_VALUE_MAX_LENGTH)).max(COMMAND_PARAMETER_VALUES_MAX)
    )
    .refine((parameters) => Object.keys(parameters).length <= COMMAND_PARAMETERS_MAX, {
      message: `At most ${COMMAND_PARAMETERS_MAX} parameters are allowed.`,
    })
    .optional()
    .describe(
      'The parameters the document takes, each as a list of strings. For AWS-RunShellScript and AWS-RunPowerShellScript: { "commands": ["uptime", "df -h"] }, optionally with "workingDirectory": ["/tmp"] and "executionTimeout": ["600"] (seconds the commands may run; defaults to 3600).'
    ),
  documentVersion: documentVersionSchema()
    .optional()
    .describe('The document version to run: "$DEFAULT" (the default), "$LATEST", or a number.'),
  comment: z
    .string()
    .max(COMMENT_MAX_LENGTH)
    .optional()
    .describe(
      `A short note stored with the command (at most ${COMMENT_MAX_LENGTH} characters), e.g. why it was run.`
    ),
  timeoutSeconds: z
    .number()
    .int()
    .min(TIMEOUT_SECONDS_MIN)
    .max(TIMEOUT_SECONDS_MAX)
    .optional()
    .describe(
      `Seconds (${TIMEOUT_SECONDS_MIN}-${TIMEOUT_SECONDS_MAX}) a node may take to start the command; a node that has not started it by then never runs it. This does not limit how long the command runs: use the document's executionTimeout parameter for that.`
    ),
});

const commandDocumentSchema = () => z.object(commandDocumentShape());
type CommandDocumentInput = z.infer<ReturnType<typeof commandDocumentSchema>>;

interface SsmCommandDocument {
  DocumentName: string;
  Parameters?: Record<string, string[]>;
  DocumentVersion?: string;
  Comment?: string;
  TimeoutSeconds?: number;
}

export const toCommandDocumentBody = ({
  documentName,
  parameters,
  documentVersion,
  comment,
  timeoutSeconds,
}: CommandDocumentInput): SsmCommandDocument => ({
  DocumentName: documentName,
  Parameters: parameters,
  DocumentVersion: documentVersion,
  Comment: comment,
  TimeoutSeconds: timeoutSeconds,
});
