/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { streamsUnitIdentifierSchema } from '@kbn/streams-schema';
import type { StreamsUnit } from '@kbn/streams-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import dedent from 'dedent';
import { STREAMS_DEFAULT_UNIT_ID } from '../../../common/constants';
import { STREAMS_UNIT_DRAFT_UI_EVENT } from '../../../common/unit_copilot';
import type { UnitDraftUiEventData } from '../../../common/unit_copilot';
import { StreamsUnitService } from '../../lib/saved_objects/streams_unit_service';
import { StatusError } from '../../lib/streams/errors/status_error';
import { designUnit, UnitDesignError } from '../../lib/unit_copilot/design_unit';
import type { DesignUnitProgress, ValidateUnitDraft } from '../../lib/unit_copilot/design_unit';
import {
  findCredentialsNeedingSecret,
  placeholderSecretsFor,
} from '../../lib/unit_copilot/draft_credentials';
import {
  hasUnitChanges,
  summarizeUnitChanges,
} from '../../lib/unit_copilot/summarize_unit_changes';
import { serializeUnitYaml } from '../../lib/unit_config/unit_yaml';
import { assertCanCreateDestinationApiKey } from '../../routes/internal/streams/destinations/destination_api_key';
import type { RouteHandlerScopedClients } from '../../routes/types';
import { abortSignalFromRequest } from '../utils/write_queue';
import {
  STREAMS_DESIGN_UNIT_TOOL_ID as DESIGN_UNIT,
  STREAMS_GET_UNIT_TOOL_ID as GET_UNIT,
} from './tool_ids';
import { getUnitClients } from './unit_access';
import type { UnitToolDependencies } from './unit_access';
import { findDraftTarget } from './unit_attachment_type';
import { toUnitToolError, toUnitToolFailure } from './unit_tool_utils';

const MAX_INSTRUCTION_LENGTH = 4000;
const MAX_REJECTION_LENGTH = 400;
const MAX_PROGRESS_PROBLEM_LENGTH = 140;

const designUnitSchema = lazySchema(() =>
  z.object({
    instruction: z
      .string()
      .trim()
      .min(1)
      .max(MAX_INSTRUCTION_LENGTH)
      .describe(
        'What the user wants the pipeline to do, in their own words and with every detail they gave: ' +
          'signals, field names, conditions, index names, endpoints. ' +
          'Keep their words for what is on the Map (processing node, routing node, line) and add no limits of your own. ' +
          'Examples: "send OTLP logs to a new index for the checkout dataset", ' +
          '"drop debug logs before they reach Elasticsearch", ' +
          '"route logs of the payments service to their own destination and keep everything else as it is".'
      ),
    unit_id: streamsUnitIdentifierSchema
      .optional()
      .describe(
        `Id of the unit to change. Use the unit_id of the Streams Map attachment. Defaults to "${STREAMS_DEFAULT_UNIT_ID}".`
      ),
  })
);

const STAGED_NOTE =
  'The draft was sent to the Streams Map this conversation is attached to, as unsaved changes. Nothing was saved or deployed, and you cannot save. ' +
  'Tell the user in two or three sentences what the draft does and ask them to review it on the Map and save it there. ' +
  'The Map shows a notice when it takes the draft. If the user says the draft did not appear, the Map was closed or was edited while the draft was made: ask them to open the Streams Map and ask again. ' +
  "If needs_setup is not empty, the draft leaves those components out because they need a secret: tell the user to add each one with the Map's own form, and that they can then ask you to wire it in. Do not print the YAML.";

const NOT_STAGED_NOTE =
  'No Streams Map is attached to this conversation, so the draft was made from the saved unit and you do not know whether a Map took it. Nothing was saved or deployed. ' +
  'The draft was sent in case the user has the Map open: it then appears there as unsaved changes, with a notice. ' +
  'Give the user the summary, and tell them that if the draft did not appear they should open the Streams Map and ask again there. Print unit_yaml only if they ask for it.';

const NOTHING_TO_DRAFT_NOTE =
  'Nothing was put on the Map, because the draft is the unit as it stands. The summary says why: the unit already does what was asked, or the request could not be drafted as asked. Tell the user which it is, in the words of the summary.';

const ONLY_SETUP_NOTE =
  'Nothing was put on the Map: what the user asked for needs the components in needs_setup, and each of them needs a secret a draft cannot carry. ' +
  "Tell the user to add each one with the Map's own form, and that they can then ask you to wire it in.";

const describeRejection = (problems: StreamsUnit.Diagnostic[]): string =>
  problems
    .map(({ code, message }) => `[${code}] ${message}`)
    .join(' ')
    .slice(0, MAX_REJECTION_LENGTH);

// The first sentence of a problem says what is wrong. The rest tells the model how to fix it.
const summarizeProblem = (message: string): string => {
  const [sentence] = message.split(/(?<=\.)\s/);
  return sentence.length > MAX_PROGRESS_PROBLEM_LENGTH
    ? `${sentence.slice(0, MAX_PROGRESS_PROBLEM_LENGTH - 1).trimEnd()}…`
    : sentence;
};

/** The line the chat shows while a step of the design runs, so a retry does not look like a hang. */
const describeProgress = (progress: DesignUnitProgress): string => {
  switch (progress.step) {
    case 'drafting':
      return 'Drafting the pipeline';
    case 'checking':
      return progress.attempt === 1
        ? 'Checking the draft'
        : `Checking the draft again (attempt ${progress.attempt})`;
    case 'fixing': {
      const others = progress.problemCount - 1;
      const more = others > 0 ? ` (and ${others} more)` : '';
      return `Fixing the draft: ${summarizeProblem(progress.problem.message)}${more}`;
    }
  }
};

const OPERATION = 'design_unit';

const VALIDATION_RETRY_DELAYS_MS = [500, 1500];

const isUnreachable = (error: unknown): boolean =>
  error instanceof StatusError && (error.statusCode === 502 || error.statusCode === 504);

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('The request was aborted.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

// Checks a draft the way `POST /internal/streams/unit/{id}/_validate` does. Secrets the user entered
// on the Map and has not saved yet are not known here, so each gets a placeholder. Remote clusters
// are not probed: that needs the real key, and the user's save does it.
const createDraftValidator = ({
  unitId,
  savedUnit,
  clients,
  deps: { unitConfigHooks, logger },
}: {
  unitId: string;
  savedUnit: StreamsUnit.Configuration;
  clients: RouteHandlerScopedClients;
  deps: UnitToolDependencies;
}): ValidateUnitDraft => {
  const {
    unitSoClient,
    encryptedSavedObjectsClient,
    canEncrypt,
    scopedClusterClient,
    isSecurityEnabled,
  } = clients;
  const service = new StreamsUnitService({
    soClient: unitSoClient,
    logger,
    validateUnit: unitConfigHooks.validate,
    prepareCredentials: unitConfigHooks.prepareCredentials,
    encryptedSavedObjectsClient,
    canEncrypt,
    assertCanMintDestinationApiKeys: async (keys) => {
      for (const { patterns } of keys) {
        await assertCanCreateDestinationApiKey({
          scopedClusterClient,
          isSecurityEnabled,
          patterns,
        });
      }
    },
  });

  return async ({ unit, signal }) => {
    const secrets = placeholderSecretsFor(
      findCredentialsNeedingSecret({ unit, baseline: savedUnit })
    );
    for (let attempt = 0; ; attempt++) {
      try {
        return await service.validateUpsert({ unitId, unit, secrets, signal });
      } catch (error) {
        // A 400 before the compile names something in the unit, which the model can change.
        if (error instanceof StatusError && error.statusCode === 400) {
          return {
            valid: false,
            diagnostics: [{ severity: 'error', code: 'rejected', message: error.message }],
          };
        }
        const delay = VALIDATION_RETRY_DELAYS_MS[attempt];
        if (delay === undefined || !isUnreachable(error) || signal?.aborted) {
          throw error;
        }
        logger.debug(`Config distributor unreachable, checking the draft again in ${delay} ms`);
        await wait(delay, signal);
      }
    }
  };
};

/** Tool that drafts a change to the unit on the Streams Map. It validates the draft and never saves it. */
export const createDesignUnitTool = (
  deps: UnitToolDependencies
): BuiltinToolDefinition<typeof designUnitSchema> => ({
  id: DESIGN_UNIT,
  type: ToolType.builtin,
  description: dedent(`
    Drafts a change to the pipeline configuration (unit) on the Streams Map from a natural language instruction. The Streams Map wires sources (OTLP, bulk, Prometheus) through processors and routing to destinations (Elasticsearch indices, remote clusters).

    The tool reads the unit as it stands on the user's Map, designs the whole unit after the change, and has it compiled and checked by the service that runs it, retrying on its own until the draft is valid. A valid draft is put on the Map as unsaved changes. It NEVER saves or deploys: the user reviews the draft on the Map and saves it there.

    **When to use:**
    - Building a pipeline: "receive OTLP logs and metrics and store them in Elasticsearch"
    - Adding or changing routing: "send error logs to their own index", "split traffic by environment"
    - Adding processing: "drop health check spans", "mask card numbers in log bodies", "rename attribute env to deployment.environment"
    - Adding, changing or removing sources and destinations

    **When NOT to use:**
    - Reading or explaining the unit: read the Streams Map attachment, or call ${GET_UNIT}
    - Processing, retention or mappings of a classic or wired stream (logs.ecs, logs.otel and their children): those are not on the Map
    - Saving or deploying: not possible from chat

    **Important:**
    - Pass the user's request as it is. Do not write YAML, component types or OTTL yourself; the tool knows the component catalogue.
    - One call per message of the user. Pass the whole request in one instruction, also when it asks for several changes at once: the tool makes them together and checks the result as a whole. Do not split a request into several calls.
    - For a follow-up message ("also drop debug logs"), call again: the tool starts from the previous draft.
    - Never pass secrets, API keys or passwords in the instruction. A component that needs one (a remote cluster, for example) is left out of the draft: the user adds it with the Map's own form.

    **Result:** status "proposal_not_applied" with a summary, the ids the draft adds, removes and changes, the components left out because they need a secret (needs_setup), and warnings to pass on to the user. retried_for only says what the tool corrected on the way and needs no mention. status "no_changes" when nothing was put on the Map: the unit already does what was asked, or everything asked for is in needs_setup. An error result lists the diagnostics the last attempt could not fix.
  `),
  tags: ['streams'],
  annotations: {
    title: 'Design Streams Map pipeline',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  // The tool reads and updates the Map attachment of a conversation, which an MCP client has none of.
  excludeFromMcp: true,
  schema: designUnitSchema,
  handler: async (
    { instruction, unit_id: requestedUnitId = STREAMS_DEFAULT_UNIT_ID },
    { request, spaceId, modelProvider, events, attachments }
  ) => {
    // The agent can name a unit no Map shows. The draft is then for the Map of the conversation.
    const conversationUnit = findDraftTarget(attachments, requestedUnitId);
    const unitId = conversationUnit?.data.unit_id ?? requestedUnitId;
    try {
      const clients = await getUnitClients({ ...deps, request, spaceId, privilege: 'manage' });

      if (conversationUnit && !conversationUnit.data.can_edit) {
        return toUnitToolError({
          operation: OPERATION,
          unitId,
          message:
            'The user can view this Streams Map and cannot change it, so there is nowhere to put a draft.',
        });
      }

      const { unit: savedUnit } = await new StreamsUnitService({
        soClient: clients.unitSoClient,
        logger: deps.logger,
      }).getUnitOrEmpty(unitId);
      const currentUnit = conversationUnit?.data.unit ?? savedUnit;

      const [{ catalogue }, model] = await Promise.all([
        deps.componentCatalogue.get(),
        modelProvider.getDefaultModel(),
      ]);

      const signal = abortSignalFromRequest(request);
      const design = await designUnit({
        instruction,
        currentUnit,
        catalogue,
        inferenceClient: model.inferenceClient,
        validate: createDraftValidator({ unitId, savedUnit, clients, deps }),
        signal,
        onProgress: (progress) => events.reportProgress(describeProgress(progress)),
      });

      const changes = summarizeUnitChanges(currentUnit, design.unit);
      if (!hasUnitChanges(changes)) {
        return {
          results: [
            {
              type: ToolResultType.other,
              data: {
                unit_id: unitId,
                status: 'no_changes',
                summary: design.summary,
                attempts: design.attempts,
                needs_setup: design.needsSetup,
                note: design.needsSetup.length > 0 ? ONLY_SETUP_NOTE : NOTHING_TO_DRAFT_NOTE,
              },
            },
          ],
        };
      }

      // Sent without an attachment too: an open Map that has not attached yet still takes a draft
      // made from the unit it shows.
      const draft: UnitDraftUiEventData = {
        unit_id: unitId,
        unit: design.unit,
        based_on: currentUnit,
        summary: design.summary,
        needs_setup: design.needsSetup,
      };
      events.sendUiEvent(STREAMS_UNIT_DRAFT_UI_EVENT, draft);
      if (conversationUnit) {
        // A follow-up call in the same round starts from this draft, not from the unit before it.
        await attachments.update(conversationUnit.attachmentId, {
          data: { ...conversationUnit.data, unit: design.unit, has_unsaved_changes: true },
        });
      }

      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              unit_id: unitId,
              status: 'proposal_not_applied',
              staged_on_map: conversationUnit !== undefined,
              summary: design.summary,
              changes,
              needs_setup: design.needsSetup,
              warnings: design.diagnostics.map(
                ({ severity, message }) => `${severity}: ${message}`
              ),
              attempts: design.attempts,
              ...(design.rejections.length > 0
                ? { retried_for: design.rejections.map(describeRejection) }
                : {}),
              ...(conversationUnit ? {} : { unit_yaml: serializeUnitYaml(design.unit) }),
              note: conversationUnit ? STAGED_NOTE : NOT_STAGED_NOTE,
            },
          },
        ],
      };
    } catch (error) {
      if (error instanceof UnitDesignError) {
        return toUnitToolError({
          operation: OPERATION,
          unitId,
          message: `No valid draft after ${error.attempts} attempts, so nothing was put on the Map. Tell the user what blocked it and ask them to rephrase or narrow the request.`,
          details: {
            attempts: error.attempts,
            diagnostics: error.diagnostics.map(({ code, message, path }) => ({
              code,
              message,
              ...(path ? { path } : {}),
            })),
          },
        });
      }
      return toUnitToolFailure({
        operation: OPERATION,
        unitId,
        action: 'design the unit',
        error,
        logger: deps.logger,
      });
    }
  },
});
