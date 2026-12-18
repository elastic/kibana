/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';

import {
  EuiBadge,
  EuiBasicTable,
  EuiBetaBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCheckableCard,
  EuiFilePicker,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormFieldset,
  EuiFormRow,
  EuiRadioGroup,
  EuiScreenReaderLive,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { SavedObjectTypeIdTuple } from '@kbn/core/public';
import type { SanitizeImportJson } from '@kbn/as-code-import-flyout-component';
import { getClientErrorMessage } from '@kbn/as-code-import-flyout-component';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { isHttpFetchError } from '@kbn/core-http-browser';
import type {
  ImportReferencedObjectsRequest,
  ImportReferencedObjectsResponse,
} from '@kbn/saved-objects-management-plugin/common';
import {
  KbnDangerCallout,
  KbnInfoCallout,
  KbnSuccessCallout,
  KbnWarningCallout,
} from '@kbn/ui-callout';

import { DASHBOARD_SAVED_OBJECT_TYPE } from '../../../common/constants';
import { importReferencedObjectsStrings as strings } from './_import_referenced_objects_strings';

type ImportMode = ImportReferencedObjectsRequest['mode'];
type ImportResult = ImportReferencedObjectsResponse['results'][number];
type ImportWarning = ImportReferencedObjectsResponse['warnings'][number];
type DecisionAction = NonNullable<ImportReferencedObjectsRequest['decisions']>[number]['action'];

const toKey = ({ type, id }: SavedObjectTypeIdTuple) => `${type}:${id}`;
// The response labels every type it lists; the raw type is only a fallback.
const getTypeLabel = ({ type_labels: typeLabels }: ImportReferencedObjectsResponse, type: string) =>
  typeLabels[type]?.singular ?? type;
const toWarningKey = ({ from, reference }: ImportWarning) => `${toKey(from)}>${toKey(reference)}`;

const mergeResponses = (
  first: ImportReferencedObjectsResponse,
  decided: ImportReferencedObjectsResponse
): ImportReferencedObjectsResponse => {
  const decidedResults = new Map(decided.results.map((result) => [toKey(result), result]));
  const results = first.results.map((result) => decidedResults.get(toKey(result)) ?? result);
  return {
    success: results.every(({ status }) => status !== 'conflict' && status !== 'error'),
    results,
    // An object retried by a decision can report the same missing reference again.
    warnings: [
      ...new Map(
        [...first.warnings, ...decided.warnings].map((warning) => [toWarningKey(warning), warning])
      ).values(),
    ],
    type_labels: { ...first.type_labels, ...decided.type_labels },
  };
};

interface ImportReferencedObjectsFlyoutProps {
  titleId: string;
  closeFlyout: () => void;
  importObjects: (body: ImportReferencedObjectsRequest) => Promise<ImportReferencedObjectsResponse>;
  /** Called once an import has written, or tried to write, the objects. */
  onImportComplete: () => void;
  /** The dashboard schema check of GA "Import dashboard"; rejects with a 4xx for any other body. */
  validateDashboardBody: SanitizeImportJson<DashboardState>;
}

/** What the chosen file holds, once its shape is known. */
type FileContent =
  | { kind: 'exportFile'; objects: ImportReferencedObjectsRequest['objects'] }
  | { kind: 'dashboardBody'; objects: ImportReferencedObjectsRequest['objects']; title: string };

const STATUS_COLORS: Record<ImportResult['status'], string> = {
  created: 'success',
  overwritten: 'success',
  reused: 'hollow',
  conflict: 'warning',
  skipped: 'default',
  error: 'danger',
};

type ExportedObject = ImportReferencedObjectsRequest['objects'][number];
type FileReadResult = { content: FileContent } | { error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isExportedObject = (value: unknown): value is ExportedObject => {
  if (!isRecord(value)) return false;
  const { type, id, data } = value;
  return typeof type === 'string' && typeof id === 'string' && isRecord(data);
};

const isHttpClientError = (error: unknown): boolean => {
  if (!isHttpFetchError(error)) return false;
  const status = error.response?.status ?? 0;
  return status >= 400 && status <= 499;
};

const getImportMode = ({
  createNewCopies,
  overwrite,
}: {
  createNewCopies: boolean;
  overwrite: boolean;
}): ImportMode => {
  if (createNewCopies) return 'new_copies';
  return overwrite ? 'overwrite' : 'request_action';
};

const readObjects = (parsed: unknown): unknown[] | undefined => {
  if (!isRecord(parsed)) return undefined;
  const { objects } = parsed;
  return Array.isArray(objects) ? objects : undefined;
};

const parseJsonFile = async (file: File): Promise<{ parsed: unknown } | undefined> => {
  try {
    return { parsed: JSON.parse(await file.text()) };
  } catch {
    return undefined;
  }
};

const readExportFile = (fileObjects: unknown[]): FileReadResult =>
  fileObjects.length > 0 && fileObjects.every(isExportedObject)
    ? { content: { kind: 'exportFile', objects: fileObjects } }
    : { error: strings.getInvalidExportFileError() };

const readDashboardBody = async (
  parsed: unknown,
  validateDashboardBody: SanitizeImportJson<DashboardState>,
  signal: AbortSignal
): Promise<FileReadResult> => {
  try {
    const { data } = await validateDashboardBody(parsed, signal);
    return {
      content: {
        kind: 'dashboardBody',
        // A fresh ID makes it a new dashboard, as GA "Import dashboard" does.
        objects: [{ type: DASHBOARD_SAVED_OBJECT_TYPE, id: uuidv4(), data }],
        title: data.title,
      },
    };
  } catch (error) {
    return {
      error: isHttpClientError(error) ? strings.getObjectBodyError() : strings.getGenericErrorText(),
    };
  }
};

const readFileContent = async (
  file: File,
  validateDashboardBody: SanitizeImportJson<DashboardState>,
  signal: AbortSignal
): Promise<FileReadResult> => {
  const json = await parseJsonFile(file);
  if (!json) return { error: strings.getInvalidJsonError() };
  const fileObjects = readObjects(json.parsed);
  if (fileObjects) return readExportFile(fileObjects);
  return readDashboardBody(json.parsed, validateDashboardBody, signal);
};

export const ImportReferencedObjectsFlyout = ({
  titleId,
  closeFlyout,
  importObjects,
  onImportComplete,
  validateDashboardBody,
}: ImportReferencedObjectsFlyoutProps) => {
  const modeGroupId = useGeneratedHtmlId({ prefix: 'importReferencedObjectsMode' });
  const conflictGroupPrefix = useGeneratedHtmlId({ prefix: 'importReferencedObjectsDecision' });
  const [fileContent, setFileContent] = useState<FileContent>();
  const [fileError, setFileError] = useState<string>();
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [createNewCopies, setCreateNewCopies] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string>();
  const [response, setResponse] = useState<ImportReferencedObjectsResponse>();
  const [decisions, setDecisions] = useState<Map<string, DecisionAction>>();

  const validateAbortRef = useRef<AbortController>();
  useEffect(() => () => validateAbortRef.current?.abort(), []);

  const objects = fileContent?.objects;
  // A new dashboard can't conflict, so a dashboard body always uses the default mode.
  const mode =
    fileContent?.kind === 'dashboardBody'
      ? 'request_action'
      : getImportMode({ createNewCopies, overwrite });

  const onFileChange = async (files: FileList | null) => {
    validateAbortRef.current?.abort();
    setFileContent(undefined);
    setFileError(undefined);
    setImportError(undefined);
    const file = files?.[0];
    if (!file) return;

    const abortController = new AbortController();
    validateAbortRef.current = abortController;
    setIsReadingFile(true);
    const result = await readFileContent(file, validateDashboardBody, abortController.signal);
    // A newer file, or closing the flyout, aborts this read.
    if (abortController.signal.aborted) return;
    validateAbortRef.current = undefined;
    setIsReadingFile(false);
    if ('error' in result) {
      setFileError(result.error);
      return;
    }
    setFileContent(result.content);
  };

  const onImport = async () => {
    if (!objects) return;
    setIsImporting(true);
    setImportError(undefined);
    try {
      const imported = await importObjects({ objects, mode });
      setResponse(imported);
      const conflicts = imported.results.filter(({ status }) => status === 'conflict');
      if (mode === 'request_action' && conflicts.length > 0) {
        setDecisions(new Map(conflicts.map((conflict) => [toKey(conflict), 'skip'])));
      }
      onImportComplete();
    } catch (error) {
      setImportError(getClientErrorMessage(error) ?? strings.getGenericErrorText());
    } finally {
      setIsImporting(false);
    }
  };

  const onFinish = async () => {
    if (!objects || !response || !decisions) return;
    setIsImporting(true);
    setImportError(undefined);
    try {
      const decided = await importObjects({
        objects,
        mode,
        decisions: response.results.flatMap(({ type, id, destination_id: destinationId }) => {
          const action = decisions.get(toKey({ type, id }));
          return action ? [{ type, id, destination_id: destinationId, action }] : [];
        }),
      });
      setResponse(mergeResponses(response, decided));
      setDecisions(undefined);
      onImportComplete();
    } catch (error) {
      setImportError(getClientErrorMessage(error) ?? strings.getGenericErrorText());
    } finally {
      setIsImporting(false);
    }
  };

  const renderImportError = () =>
    importError && (
      <>
        <KbnDangerCallout
          title={strings.getErrorTitle()}
          data-test-subj="importReferencedObjectsError"
        >
          {importError}
        </KbnDangerCallout>
        <EuiSpacer size="m" />
      </>
    );

  const renderConflicts = (
    imported: ImportReferencedObjectsResponse,
    conflicts: ImportResult[],
    pending: Map<string, DecisionAction>
  ) => (
    <>
      {renderImportError()}
      <KbnWarningCallout
        title={strings.getConflictsTitle(conflicts.length)}
        text={<p>{strings.getConflictsDescription()}</p>}
        data-test-subj="importReferencedObjectsConflicts"
      />
      <EuiSpacer size="m" />
      {conflicts.map(({ type, id }) => {
        const key = toKey({ type, id });
        const optionId = (action: DecisionAction) => `${conflictGroupPrefix}-${key}-${action}`;
        return (
          <React.Fragment key={key}>
            <EuiRadioGroup
              legend={{ children: `${getTypeLabel(imported, type)} ${id}` }}
              name={`${conflictGroupPrefix}-${key}`}
              idSelected={optionId(pending.get(key) ?? 'skip')}
              onChange={(selected) =>
                setDecisions(
                  new Map(pending).set(
                    key,
                    selected === optionId('overwrite') ? 'overwrite' : 'skip'
                  )
                )
              }
              options={[
                { id: optionId('overwrite'), label: strings.getOverwriteActionLabel() },
                { id: optionId('skip'), label: strings.getSkipActionLabel() },
              ]}
              data-test-subj="importReferencedObjectsDecision"
            />
            <EuiSpacer size="m" />
          </React.Fragment>
        );
      })}
    </>
  );

  const renderResults = (imported: ImportReferencedObjectsResponse) => {
    const { success, results, warnings } = imported;
    const typeLabel = (type: string) => getTypeLabel(imported, type);
    const written = results.filter(
      ({ status }) => status === 'created' || status === 'overwritten'
    );
    const importedKeys = new Set(written.map(toKey));
    // Only objects that were written can show a broken panel; a skipped or conflicting one is unchanged.
    const importedWarnings = warnings.filter(({ from }) => importedKeys.has(toKey(from)));
    const reused = results.filter(({ status }) => status === 'reused');
    const Callout = success ? KbnSuccessCallout : KbnWarningCallout;
    return (
      <>
        <Callout
          title={strings.getResultsSummary(written.length, results.length, reused.length)}
          data-test-subj="importReferencedObjectsSummary"
        />
        <EuiSpacer size="m" />
        {reused.length > 0 && (
          <>
            <KbnInfoCallout
              title={strings.getReusedTitle()}
              text={<p>{strings.getReusedDescription()}</p>}
              data-test-subj="importReferencedObjectsReused"
            >
              <ul>
                {reused.map(({ type, id }) => (
                  <li key={`${type}:${id}`}>
                    <strong>{typeLabel(type)}</strong> {id}
                  </li>
                ))}
              </ul>
            </KbnInfoCallout>
            <EuiSpacer size="m" />
          </>
        )}
        {importedWarnings.length > 0 && (
          <>
            <KbnWarningCallout
              title={strings.getWarningsTitle(importedWarnings.length)}
              text={<p>{strings.getWarningsDescription()}</p>}
              data-test-subj="importReferencedObjectsWarnings"
            >
              <ul>
                {importedWarnings.map((warning) => (
                  <li key={toWarningKey(warning)}>
                    {strings.getMissingReferenceText({
                      fromType: typeLabel(warning.from.type),
                      fromId: warning.from.id,
                      referenceType: typeLabel(warning.reference.type),
                      referenceId: warning.reference.id,
                    })}
                  </li>
                ))}
              </ul>
            </KbnWarningCallout>
            <EuiSpacer size="m" />
          </>
        )}
        <EuiBasicTable<ImportResult>
          tableCaption={strings.getResultsTableCaption()}
          items={results}
          rowHeader="id"
          columns={[
            {
              name: strings.getTypeColumnName(),
              render: ({ type }: ImportResult) => typeLabel(type),
            },
            { field: 'id', name: strings.getIdColumnName() },
            {
              name: strings.getDestinationIdColumnName(),
              render: ({ id, destination_id: destinationId }: ImportResult) =>
                destinationId === id ? '' : destinationId,
            },
            {
              name: strings.getStatusColumnName(),
              render: ({ status, error }: ImportResult) => (
                <EuiFlexGroup direction="column" gutterSize="xs" alignItems="flexStart">
                  <EuiBadge color={STATUS_COLORS[status]}>
                    {strings.getStatusLabel(status)}
                  </EuiBadge>
                  {status === 'conflict' && (
                    <EuiText size="xs">{strings.getConflictMessage()}</EuiText>
                  )}
                  {error && <EuiText size="xs">{error.message}</EuiText>}
                </EuiFlexGroup>
              ),
            },
          ]}
          data-test-subj="importReferencedObjectsResults"
        />
      </>
    );
  };

  const renderModeControl = () => (
    <EuiFormFieldset
      legend={{ children: strings.getModeLegend() }}
      data-test-subj="importReferencedObjectsMode"
    >
      <EuiCheckableCard
        id={`${modeGroupId}-checkExisting`}
        name={modeGroupId}
        label={strings.getCheckExistingLabel()}
        checked={!createNewCopies}
        onChange={() => setCreateNewCopies(false)}
      >
        <EuiRadioGroup
          name={`${modeGroupId}-conflicts`}
          idSelected={overwrite ? `${modeGroupId}-overwrite` : `${modeGroupId}-requestAction`}
          onChange={(id) => setOverwrite(id === `${modeGroupId}-overwrite`)}
          disabled={createNewCopies}
          options={[
            { id: `${modeGroupId}-overwrite`, label: strings.getOverwriteLabel() },
            { id: `${modeGroupId}-requestAction`, label: strings.getRequestActionLabel() },
          ]}
        />
      </EuiCheckableCard>
      <EuiSpacer size="s" />
      <EuiCheckableCard
        id={`${modeGroupId}-newCopies`}
        name={modeGroupId}
        label={strings.getNewCopiesLabel()}
        checked={createNewCopies}
        onChange={() => setCreateNewCopies(true)}
      >
        <EuiText size="xs" color="subdued">
          <p>{strings.getNewCopiesHelpText()}</p>
        </EuiText>
      </EuiCheckableCard>
    </EuiFormFieldset>
  );

  const getFileHelpText = () => {
    if (fileContent?.kind === 'dashboardBody') {
      return strings.getDashboardBodyInFile(fileContent.title);
    }
    return fileContent ? strings.getObjectsInFile(fileContent.objects.length) : undefined;
  };

  const renderForm = () => (
    <>
      <EuiText size="s">
        <p>{strings.getDescription()}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {renderImportError()}
      <EuiForm fullWidth>
        <EuiFormRow
          fullWidth
          label={strings.getFilePickerLabel()}
          isInvalid={Boolean(fileError)}
          error={fileError}
          helpText={getFileHelpText()}
        >
          <EuiFilePicker
            fullWidth
            accept=".json"
            onChange={onFileChange}
            isInvalid={Boolean(fileError)}
            isLoading={isReadingFile}
            data-test-subj="importReferencedObjectsFilePicker"
          />
        </EuiFormRow>
        <EuiScreenReaderLive isActive={Boolean(fileError)}>{fileError ?? ''}</EuiScreenReaderLive>
        {fileContent?.kind !== 'dashboardBody' && (
          <>
            <EuiSpacer size="m" />
            {renderModeControl()}
          </>
        )}
      </EuiForm>
    </>
  );

  const renderBody = () => {
    if (!response) return renderForm();
    if (!decisions) return renderResults(response);
    return renderConflicts(
      response,
      response.results.filter((result) => decisions.has(toKey(result))),
      decisions
    );
  };

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{strings.getFlyoutTitle()}</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiBetaBadge
          label={strings.getTechnicalPreviewLabel()}
          tooltipContent={strings.getTechnicalPreviewTooltip()}
          size="s"
        />
      </EuiFlyoutHeader>
      <EuiFlyoutBody>{renderBody()}</EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={closeFlyout} data-test-subj="importReferencedObjectsClose">
              {response ? strings.getCloseButtonLabel() : strings.getCancelButtonLabel()}
            </EuiButtonEmpty>
          </EuiFlexItem>
          {decisions && (
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                isLoading={isImporting}
                onClick={onFinish}
                data-test-subj="importReferencedObjectsFinishButton"
              >
                {strings.getFinishButtonLabel()}
              </EuiButton>
            </EuiFlexItem>
          )}
          {!response && (
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                isDisabled={!objects || isReadingFile}
                isLoading={isImporting}
                onClick={onImport}
                data-test-subj="importReferencedObjectsImportButton"
              >
                {strings.getImportButtonLabel()}
              </EuiButton>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
};
