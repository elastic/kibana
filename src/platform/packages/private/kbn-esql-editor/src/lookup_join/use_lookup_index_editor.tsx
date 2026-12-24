/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { AggregateQuery } from '@kbn/es-query';
import {
  ACTION_EDIT_LOOKUP_INDEX,
  type EditLookupIndexContentContext,
  type IndexAutocompleteItem,
} from '@kbn/esql-types';
import { getLookupJoinTargets } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { monaco } from '@kbn/code-editor';
import { useDebounceFn } from '@kbn/react-hooks';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { firstValueFrom, of } from 'rxjs';
import type { ApplicationStart } from '@kbn/core/public';
import type { ESQLEditorDeps } from '../types';
import {
  appendIndexToJoinCommandByName,
  appendIndexToJoinCommandByPosition,
} from './append_index_to_join_command';
import type { LookupIndexPrivileges } from './use_lookup_index_privileges';
import { useLookupIndexPrivileges } from './use_lookup_index_privileges';

/**
 * monaco editor command ID for opening the lookup index flyout.
 */
export const COMMAND_ID = 'esql.lookup_index.create';

export interface IndexEditorCommandArgs {
  indexName: string;
  targetStart?: string;
  doesIndexExist?: boolean;
  canEditIndex?: boolean;
  triggerSource?: string;
  highestPrivilege?: string; // The highest user privilege for the given index ( create, edit, read )
}

async function isCurrentAppSupported(
  currentAppId$: ApplicationStart['currentAppId$'] | undefined
): Promise<boolean> {
  const currentApp = await firstValueFrom(currentAppId$ ?? of(undefined));
  return currentApp === 'discover';
}

async function isLookupIndexEditorAvailable(
  uiActions: UiActionsStart,
  currentAppId$: ApplicationStart['currentAppId$'] | undefined
): Promise<boolean> {
  return (
    uiActions.hasAction(ACTION_EDIT_LOOKUP_INDEX) && (await isCurrentAppSupported(currentAppId$))
  );
}

/**
 * Creates a command string for the lookup index badge in the ESQL editor.
 */
export function getMonacoCommandString(
  indexName: string,
  isExistingIndex: boolean,
  indexPrivileges: LookupIndexPrivileges,
  isClosedIndex?: boolean,
  canOpenEditor = true,
  targetStart?: number
): string | undefined {
  if (isClosedIndex) {
    return i18n.translate('esqlEditor.lookupIndex.closed', {
      defaultMessage: '⚠ Index is closed — reopen it before using it in a lookup join.',
    });
  }

  // Create, edit and view all open the lookup index editor, which is registered by X-Pack
  if (!canOpenEditor) {
    return;
  }

  const { canEditIndex, canReadIndex, canCreateIndex } = indexPrivileges;

  let actionLabel = '';
  if (isExistingIndex) {
    if (canEditIndex) {
      actionLabel = i18n.translate('esqlEditor.lookupIndex.edit', {
        defaultMessage: 'Edit lookup index',
      });
    } else if (canReadIndex) {
      actionLabel = i18n.translate('esqlEditor.lookupIndex.view', {
        defaultMessage: 'View lookup index',
      });
    }
  } else {
    if (canCreateIndex) {
      actionLabel = i18n.translate('esqlEditor.lookupIndex.create', {
        defaultMessage: 'Create lookup index',
      });
    }
  }

  if (!actionLabel) {
    return;
  }

  const highestPrivilege = getHighestPrivilegeLevel(indexPrivileges);

  return `[${actionLabel}](command:${COMMAND_ID}?${encodeURIComponent(
    JSON.stringify({
      indexName,
      doesIndexExist: isExistingIndex,
      canEditIndex,
      triggerSource: 'esql_hover',
      highestPrivilege,
      targetStart: targetStart?.toString(),
    })
  )})`;
}

const DEBOUNCE_OPTIONS_PRIVILEGE_CHECK = { wait: 300, leading: true, trailing: false };

/**
 * Hook to determine if the current user has the necessary privileges to create a lookup index.
 */
export const useCanCreateLookupIndex = () => {
  const {
    services: { uiActions, application },
  } = useKibana<ESQLEditorDeps>();
  const { getPermissions } = useLookupIndexPrivileges();

  const { run } = useDebounceFn(async (indexName?: string) => {
    if ((await isLookupIndexEditorAvailable(uiActions, application?.currentAppId$)) === false) {
      return false;
    }

    try {
      const resultIndexName = indexName || '*';
      const permissions = await getPermissions([resultIndexName]);
      return permissions[resultIndexName]?.canCreateIndex ?? false;
    } catch (e) {
      return false;
    }
  }, DEBOUNCE_OPTIONS_PRIVILEGE_CHECK);

  return run as (indexName: string) => Promise<boolean>;
};

const DEBOUNCE_OPTIONS_FOR_DECORATOR = { wait: 500 };

/**
 * Hook to register a custom command and tokens for lookup indices in the ESQL editor.
 * @param editorRef
 * @param editorModel
 * @param getLookupIndices
 * @param query
 * @param onIndexCreated
 */
export const useLookupIndexCommand = (
  editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>,
  editorModel: React.MutableRefObject<monaco.editor.ITextModel | undefined>,
  getLookupIndices: (() => Promise<{ indices: IndexAutocompleteItem[] }>) | undefined,
  query: AggregateQuery,
  onIndexCreated: (resultQuery: string) => Promise<void>,
  onNewFieldsAddedToIndex?: (indexName: string) => void,
  onOpenIndexInDiscover?: EditLookupIndexContentContext['onOpenIndexInDiscover']
) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { uiActions, application },
  } = useKibana<ESQLEditorDeps>();
  const { getPermissions } = useLookupIndexPrivileges();

  const decorationIdsRef = useRef<string[]>([]);

  const lookupIndexBaseBadgeClassName = 'lookupIndexBadge';
  const lookupIndexAddBadgeClassName = 'lookupIndexAddBadge';
  const lookupIndexEditBadgeClassName = 'lookupIndexEditBadge';
  const lookupIndexClosedBadgeClassName = 'lookupIndexClosedBadge';
  const lookupIndexBadgeStyle = css`
    .${lookupIndexBaseBadgeClassName} {
      white-space: nowrap;
      text-align: start;
      color: ${euiTheme.colors.textParagraph};
    }

    .${lookupIndexAddBadgeClassName} {
    }

    .${lookupIndexEditBadgeClassName} {
      border-bottom: ${euiTheme.border.width.thick} dotted ${euiTheme.colors.textParagraph};
    }

    .${lookupIndexClosedBadgeClassName} {
      border-bottom: ${euiTheme.border.width.thick} dotted ${euiTheme.colors.warning};
      color: ${euiTheme.colors.warning};
    }
  `;

  const { run: addLookupIndicesDecorator } = useDebounceFn(async () => {
    if ((await isCurrentAppSupported(application?.currentAppId$)) === false) {
      return false;
    }

    const model = editorModel.current;
    if (!model) return;
    const version = model.getVersionId();
    const targets = getLookupJoinTargets(model.getValue());
    if (!targets.length) {
      decorationIdsRef.current = model.deltaDecorations(decorationIdsRef.current, []);
      return;
    }

    const existingIndices = getLookupIndices ? await getLookupIndices() : { indices: [] };
    const indicesByName = new Map<string, IndexAutocompleteItem>();
    for (const index of existingIndices.indices) {
      indicesByName.set(index.name, index);
      for (const alias of index.aliases ?? []) {
        indicesByName.set(alias, index);
      }
    }
    const lookupIndices = [...new Set(targets.map(({ name }) => name))];
    const nonClosedIndices = lookupIndices.filter((name) => !indicesByName.get(name)?.isClosed);
    const permissions = nonClosedIndices.length ? await getPermissions(nonClosedIndices) : {};
    if (editorModel.current !== model || model.getVersionId() !== version) return;
    const canOpenEditor = uiActions.hasAction(ACTION_EDIT_LOOKUP_INDEX);
    const newDecorations: monaco.editor.IModelDeltaDecoration[] = [];

    for (const { name: lookupIndex, location } of targets) {
      const existingIndex = indicesByName.get(lookupIndex);
      const isExistingIndex = !!existingIndex;
      const isClosedIndex = existingIndex?.isClosed;

      const commandString = getMonacoCommandString(
        lookupIndex,
        isExistingIndex,
        permissions[lookupIndex],
        isClosedIndex,
        canOpenEditor,
        isExistingIndex ? undefined : location.min
      );

      if (!commandString) continue;

      let badgeClassName: string;
      if (isClosedIndex) {
        badgeClassName = lookupIndexClosedBadgeClassName;
      } else if (isExistingIndex) {
        badgeClassName = lookupIndexEditBadgeClassName;
      } else {
        badgeClassName = lookupIndexAddBadgeClassName;
      }

      const start = model.getPositionAt(location.min);
      const end = model.getPositionAt(location.max + 1);
      newDecorations.push({
        range: {
          startLineNumber: start.lineNumber,
          startColumn: start.column,
          endLineNumber: end.lineNumber,
          endColumn: end.column,
        },
        options: {
          isWholeLine: false,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          hoverMessage: {
            value: commandString,
            isTrusted: true,
          },

          inlineClassName: lookupIndexBaseBadgeClassName + ' ' + badgeClassName,
        },
      });
    }
    decorationIdsRef.current = model.deltaDecorations(decorationIdsRef.current, newDecorations);
  }, DEBOUNCE_OPTIONS_FOR_DECORATOR);

  const onFlyoutClose = useCallback(
    async (
      { indexName: initialIndexName, targetStart }: IndexEditorCommandArgs,
      resultIndexName: string | null,
      indexCreated: boolean,
      indexHasNewFields: boolean
    ) => {
      if (indexHasNewFields && resultIndexName) {
        onNewFieldsAddedToIndex?.(resultIndexName);
      }

      if (!indexCreated || resultIndexName === null) return;

      const currentQuery = editorModel.current?.getValue() ?? query.esql;
      const offset = targetStart === undefined ? undefined : Number(targetStart);
      let resultQuery: string;
      if (initialIndexName) {
        resultQuery = appendIndexToJoinCommandByName(
          currentQuery,
          initialIndexName,
          resultIndexName,
          offset
        );
      } else {
        const cursorPosition =
          offset === undefined
            ? editorRef.current?.getPosition()
            : editorModel.current?.getPositionAt(offset);
        if (!cursorPosition) throw new Error('Could not find a cursor position in the editor');
        resultQuery = appendIndexToJoinCommandByPosition(
          currentQuery,
          cursorPosition,
          resultIndexName
        );
      }

      await onIndexCreated(resultQuery);

      if (currentQuery === resultQuery) {
        // The query might be unchanged, but the lookup index is created,
        // so we need to force an update of the lookup index decorators.
        await addLookupIndicesDecorator();
      }
    },
    [
      editorRef,
      editorModel,
      onIndexCreated,
      query.esql,
      onNewFieldsAddedToIndex,
      addLookupIndicesDecorator,
    ]
  );

  const openFlyout = useCallback(
    async (args: IndexEditorCommandArgs) => {
      const {
        indexName,
        doesIndexExist = false,
        canEditIndex = true,
        triggerSource = 'esql_autocomplete',
      } = args;
      await uiActions.executeTriggerActions('EDIT_LOOKUP_INDEX_CONTENT_TRIGGER_ID', {
        indexName,
        doesIndexExist,
        canEditIndex,
        triggerSource,
        onClose: async ({
          indexName: resultIndexName,
          indexCreatedDuringFlyout,
          indexHasNewFields,
        }) => {
          await onFlyoutClose(args, resultIndexName, indexCreatedDuringFlyout, indexHasNewFields);
        },
        onOpenIndexInDiscover,
      } satisfies EditLookupIndexContentContext);
    },
    [onFlyoutClose, onOpenIndexInDiscover, uiActions]
  );

  const openFlyoutRef = useRef(openFlyout);
  useEffect(() => {
    openFlyoutRef.current = openFlyout;
  }, [openFlyout]);

  useEffect(function registerCommandOnMount() {
    const disposable = monaco.editor.registerCommand(
      COMMAND_ID,
      async (_, args: IndexEditorCommandArgs) => {
        await openFlyoutRef.current(args);
      }
    );
    return () => {
      disposable.dispose();
    };
  }, []);

  return {
    addLookupIndicesDecorator,
    lookupIndexBadgeStyle,
  };
};

/**
 * Determines the highest privilege level.
 */
function getHighestPrivilegeLevel(indexPrivileges: LookupIndexPrivileges): string {
  const { canCreateIndex, canEditIndex, canReadIndex } = indexPrivileges;

  if (canCreateIndex) return 'create';
  if (canEditIndex) return 'edit';
  if (canReadIndex) return 'read';
  return '';
}
