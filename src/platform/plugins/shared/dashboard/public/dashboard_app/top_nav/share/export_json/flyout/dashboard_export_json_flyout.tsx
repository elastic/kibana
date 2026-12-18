/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useState } from 'react';

import { EuiAccordion, EuiText, EuiTitle, useGeneratedHtmlId } from '@elastic/eui';
import {
  buildExportJsonFilename,
  ExportJsonFlyoutContent,
  type ExportJsonFile,
  type ExportJsonFileList,
  type UseConsoleUrl,
} from '@kbn/as-code-export-flyout-component';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { getClientErrorMessage } from '@kbn/as-code-import-flyout-component';
import type { ExportReferencedObjectsResponse } from '@kbn/saved-objects-management-plugin/common';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';

import {
  DASHBOARD_API_PATH,
  DASHBOARD_SAVED_OBJECT_TYPE,
} from '../../../../../../common/constants';
import { getTypeLabel } from '../../../../../utils/get_type_label';
import { exportReferencedObjectsStrings as strings } from '../../export_referenced_objects/_export_referenced_objects_strings';
import { DashboardStateExportJsonFlyout } from './dashboard_state_export_json_flyout';

type ExportResponse = ExportReferencedObjectsResponse;
type ExportedObject = ExportResponse['objects'][number];
type ExportProblem = ExportResponse['problems'][number];
type TypeLabels = ExportResponse['type_labels'];
type ExcludedObject = Pick<ExportedObject, 'type' | 'id'>;
/** The excluded objects, keyed by their file's ID. */
type Exclusions = ReadonlyMap<string, ExcludedObject>;
type ExportDashboards = (
  ids: string[],
  exclude?: readonly ExcludedObject[]
) => Promise<ExportResponse>;

const FILTER_DELAY_MS = 400;

const NO_EXCLUSIONS: Exclusions = new Map();

/** Object files are named `<type>-<id>.json`, so a title can name the Export file the same. */
const EXPORT_FILE_ID = 'exportFile';

interface DashboardExportJsonFlyoutProps {
  /** Names the Export file, or the file of a dashboard that was never saved. */
  title: string;
  dashboardIds: string[];
  hasUnsavedChanges: boolean;
  /** Set while the open dashboard has never been saved, so only its on-screen state can be exported. */
  neverSaved?: { getExportJson: () => DashboardState };
  exportDashboards: ExportDashboards;
  downloadExportJson: (filename: string, content: string) => void;
  closeFlyout: () => void;
  canOpenInConsole: boolean;
  useConsoleUrl?: UseConsoleUrl;
  titleId?: string;
}

// Referenced types listed first, in this order; any other type follows, alphabetically by label.
const TYPE_ORDER: readonly string[] = [
  'index-pattern',
  'tag',
  'lens',
  'search',
  'links',
  'markdown',
  'vega',
];

const getObjectTitle = ({
  id,
  data: { title, name, index_pattern: indexPattern },
}: ExportedObject): string =>
  [title, name, indexPattern].find(
    (label): label is string => typeof label === 'string' && label.length > 0
  ) ?? id;

const toJson = (value: object) => JSON.stringify(value, null, 2);

const toDownloadName = ({ type, id }: ExcludedObject) => `${type}-${id}.json`;

// Only a client error's message is meant for the user.
const toUserMessage = (error: unknown) =>
  getClientErrorMessage(error) ?? strings.getGenericErrorText();

const compareTypes =
  (getLabel: (type: string) => string) =>
  (a: string, b: string): number => {
    const [rankA, rankB] = [a, b].map((type) => {
      const rank = TYPE_ORDER.indexOf(type);
      return rank === -1 ? TYPE_ORDER.length : rank;
    });
    return rankA - rankB || getLabel(a).localeCompare(getLabel(b));
  };

const groupProblemsByRoot = (problems: readonly ExportProblem[]): Map<string, ExportProblem[]> => {
  const byRoot = new Map<string, ExportProblem[]>();
  problems.forEach((problem) =>
    problem.roots.forEach((root) => byRoot.set(root, [...(byRoot.get(root) ?? []), problem]))
  );
  return byRoot;
};

const splitRoots = (objects: readonly ExportedObject[], dashboardIds: readonly string[]) => {
  const rootIds = new Set(dashboardIds);
  const isRoot = ({ type, id }: ExcludedObject) =>
    type === DASHBOARD_SAVED_OBJECT_TYPE && rootIds.has(id);
  return {
    roots: dashboardIds.flatMap(
      (id) => objects.find((object) => isRoot(object) && object.id === id) ?? []
    ),
    referenced: objects.filter((object) => !isRoot(object)),
  };
};

const groupByType = (referenced: readonly ExportedObject[], typeLabels: TypeLabels) =>
  [...new Set(referenced.map(({ type }) => type))]
    .sort(compareTypes((type) => getTypeLabel(typeLabels, type, 'plural')))
    .map((type) => ({
      type,
      objects: referenced
        .filter((object) => object.type === type)
        .sort((a, b) => getObjectTitle(a).localeCompare(getObjectTitle(b))),
    }));

const toObjectFile = (
  object: ExportedObject,
  { api_paths: apiPaths, type_labels: typeLabels }: ExportResponse
): ExportJsonFile => {
  const { type, id, data } = object;
  const apiPath = apiPaths[type];
  return {
    downloadName: toDownloadName(object),
    title: getObjectTitle(object),
    typeLabel: getTypeLabel(typeLabels, type),
    content: toJson(data),
    consoleRequest: apiPath
      ? { method: 'PUT', path: `kbn:${apiPath}/${id}`, body: data }
      : undefined,
  };
};

const toReferencedFile = (
  object: ExportedObject,
  response: ExportResponse,
  exclusions: Exclusions
): ExportJsonFile => {
  const file = toObjectFile(object, response);
  return { ...file, groupId: object.type, isIncluded: !exclusions.has(file.downloadName) };
};

const toExportFile = (
  title: string,
  exportResponse: ExportResponse | undefined
): ExportJsonFile => {
  const downloadName = buildExportJsonFilename(title, '.json');
  return {
    id: EXPORT_FILE_ID,
    downloadName,
    title: downloadName,
    typeLabel: strings.getExportFileTypeLabel(),
    // Without the API paths and labels, the Export file is what `_import` takes.
    content: exportResponse
      ? toJson({ objects: exportResponse.objects, problems: exportResponse.problems })
      : '',
    consoleRequest: exportResponse
      ? {
          method: 'POST',
          path: `kbn:${DASHBOARD_API_PATH}/_import`,
          body: { objects: exportResponse.objects },
        }
      : undefined,
    isLoading: exportResponse === undefined,
  };
};

const updateExclusions = (
  current: Exclusions,
  referenced: readonly ExportedObject[],
  fileIds: readonly string[],
  isIncluded: boolean
): Exclusions => {
  const referencedById = new Map(
    referenced.map(({ type, id }) => [toDownloadName({ type, id }), { type, id }])
  );
  const next = new Map(current);
  fileIds.forEach((fileId) => {
    const object = referencedById.get(fileId);
    if (!object) return;
    if (isIncluded) next.delete(fileId);
    else next.set(fileId, object);
  });
  return next.size === 0 ? NO_EXCLUSIONS : next;
};

/** Requests the export without the excluded objects once the selection stops changing. */
const useFilteredExport = (
  dashboardIds: string[],
  exclusions: Exclusions,
  exportDashboards: ExportDashboards
) => {
  // Kept with the exclusions it was requested for, so a stale response is never shown as current.
  const [filtered, setFiltered] = useState<{
    exclusions: Exclusions;
    response?: ExportResponse;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (exclusions.size === 0) return;
    let isCurrent = true;
    const timer = setTimeout(async () => {
      try {
        const response = await exportDashboards(dashboardIds, [...exclusions.values()]);
        if (isCurrent) setFiltered({ exclusions, response });
      } catch (error) {
        if (isCurrent) setFiltered({ exclusions, error: toUserMessage(error) });
      }
    }, FILTER_DELAY_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [dashboardIds, exclusions, exportDashboards, attempt]);

  const retry = useCallback(() => {
    setFiltered(undefined);
    setAttempt((current) => current + 1);
  }, []);

  const isCurrent = filtered?.exclusions === exclusions;
  return {
    response: isCurrent ? filtered?.response : undefined,
    latestResponse: filtered?.response,
    error: isCurrent ? filtered?.error : undefined,
    retry,
  };
};

const ProblemsBanner = ({
  problems,
  hasUnsavedChanges,
  getRootTitle,
  typeLabels,
  onDismiss,
}: {
  problems: readonly ExportProblem[];
  hasUnsavedChanges: boolean;
  getRootTitle: (id: string) => string;
  typeLabels: TypeLabels;
  onDismiss: () => void;
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'dashboardExportJsonProblems' });
  const [isExpanded, setIsExpanded] = useState(false);
  const count = problems.length + (hasUnsavedChanges ? 1 : 0);
  return (
    <KbnWarningCallout
      title={strings.getProblemsTitle(count)}
      size="s"
      onDismiss={onDismiss}
      data-test-subj="dashboardExportJsonProblems"
    >
      <EuiAccordion
        id={accordionId}
        initialIsOpen={false}
        onToggle={setIsExpanded}
        paddingSize="s"
        buttonContent={isExpanded ? strings.getHideDetails() : strings.getShowDetails()}
      >
        <EuiText size="s">
          {hasUnsavedChanges && <p>{strings.getUnsavedChangesProblem()}</p>}
          {[...groupProblemsByRoot(problems)].map(([root, rootProblems]) => (
            <div key={root}>
              <EuiTitle size="xxs">
                <h3>{getRootTitle(root)}</h3>
              </EuiTitle>
              <ul>
                {rootProblems.map(({ type, id, message }, index) => (
                  // Problems can repeat, such as one per dropped panel of the same type.
                  <li key={index}>
                    {strings.getProblemText({ type: getTypeLabel(typeLabels, type), id, message })}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </EuiText>
      </EuiAccordion>
    </KbnWarningCallout>
  );
};

const SavedDashboardsExportJsonFlyout = ({
  title,
  dashboardIds,
  hasUnsavedChanges,
  exportDashboards,
  downloadExportJson,
  closeFlyout,
  canOpenInConsole,
  useConsoleUrl,
  titleId,
}: Omit<DashboardExportJsonFlyoutProps, 'neverSaved'>) => {
  const getExportRequest = useCallback(() => ({ ids: dashboardIds }), [dashboardIds]);

  const prepareExport = useCallback(
    async ({ ids }: { ids: string[] }) => {
      try {
        return { data: await exportDashboards(ids), warnings: [] };
      } catch (error) {
        throw new Error(toUserMessage(error));
      }
    },
    [exportDashboards]
  );

  const [exclusions, setExclusions] = useState<Exclusions>(NO_EXCLUSIONS);
  const filteredExport = useFilteredExport(dashboardIds, exclusions, exportDashboards);

  // Each object's preview comes from the unfiltered response, so excluded objects stay previewable.
  const getFileList = useCallback(
    (response: ExportResponse): ExportJsonFileList => {
      const { objects, type_labels: typeLabels } = response;
      const exportResponse = exclusions.size === 0 ? response : filteredExport.response;
      // The banner keeps the latest problems while a new selection loads.
      const { problems } = exportResponse ?? filteredExport.latestResponse ?? response;
      const { roots, referenced } = splitRoots(objects, dashboardIds);
      const byType = groupByType(referenced, typeLabels);
      const exportFile = toExportFile(title, exportResponse);
      const rootTitles = new Map(roots.map((root) => [root.id, getObjectTitle(root)]));

      return {
        files: [
          exportFile,
          ...roots.map((root) => toObjectFile(root, response)),
          ...byType.flatMap(({ objects: typeObjects }) =>
            typeObjects.map((object) => toReferencedFile(object, response, exclusions))
          ),
        ],
        groups: byType.map(({ type }) => ({
          id: type,
          label: getTypeLabel(typeLabels, type, 'plural'),
        })),
        document: exportFile,
        onIncludedChange: (fileIds, isIncluded) =>
          setExclusions((current) => updateExclusions(current, referenced, fileIds, isIncluded)),
        renderBanner:
          problems.length > 0 || hasUnsavedChanges
            ? ({ onDismiss }) => (
                <ProblemsBanner
                  problems={problems}
                  hasUnsavedChanges={hasUnsavedChanges}
                  getRootTitle={(id) => rootTitles.get(id) ?? id}
                  typeLabels={typeLabels}
                  onDismiss={onDismiss}
                />
              )
            : undefined,
      };
    },
    [
      dashboardIds,
      exclusions,
      filteredExport.latestResponse,
      filteredExport.response,
      hasUnsavedChanges,
      title,
    ]
  );

  return (
    <ExportJsonFlyoutContent<{ ids: string[] }, ExportResponse>
      title={title}
      objectType={DASHBOARD_SAVED_OBJECT_TYPE}
      closeFlyout={closeFlyout}
      dataTestSubjPrefix="dashboard"
      downloadExportJson={downloadExportJson}
      isTechnicalPreview
      titleId={titleId}
      getExportJson={getExportRequest}
      prepareExportJson={prepareExport}
      getFileList={getFileList}
      headerNotice={
        filteredExport.error ? (
          <KbnDangerCallout
            title={strings.getFilterErrorTitle()}
            text={filteredExport.error}
            size="s"
            actionProps={{
              primary: { children: strings.getRetryLabel(), onClick: filteredExport.retry },
            }}
            data-test-subj="dashboardExportJsonFilterError"
          />
        ) : undefined
      }
      openInConsole={{
        canShow: canOpenInConsole,
        // Each file carries its own request.
        getRequest: () => '',
        useUrl: useConsoleUrl,
      }}
    />
  );
};

/** Export → JSON with referenced objects: the Export file and every object body it holds. */
export const DashboardExportJsonFlyout = ({
  neverSaved,
  ...props
}: DashboardExportJsonFlyoutProps) => {
  if (!neverSaved) return <SavedDashboardsExportJsonFlyout {...props} />;

  const { title, closeFlyout, downloadExportJson, canOpenInConsole, useConsoleUrl, titleId } =
    props;
  return (
    <DashboardStateExportJsonFlyout
      title={title}
      objectType={DASHBOARD_SAVED_OBJECT_TYPE}
      getExportJson={neverSaved.getExportJson}
      closeFlyout={closeFlyout}
      downloadExportJson={downloadExportJson}
      canOpenInConsole={canOpenInConsole}
      useConsoleUrl={useConsoleUrl}
      isTechnicalPreview
      titleId={titleId}
      headerNotice={
        <KbnInfoCallout
          title={strings.getUnsavedTitle()}
          text={strings.getUnsavedText()}
          size="s"
          data-test-subj="dashboardExportJsonNeverSaved"
        />
      }
    />
  );
};
