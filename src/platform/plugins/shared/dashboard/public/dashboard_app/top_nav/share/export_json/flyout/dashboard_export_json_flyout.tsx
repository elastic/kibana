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
  ExportJsonFlyoutContent,
  type ExportJsonFile,
  type ExportJsonFileList,
  type UseConsoleUrl,
} from '@kbn/as-code-export-flyout-component';
import { getClientErrorMessage } from '@kbn/as-code-import-flyout-component';
import { i18n } from '@kbn/i18n';
import type { ExportReferencedObjectsResponse } from '@kbn/saved-objects-management-plugin/common';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';

import {
  DASHBOARD_API_PATH,
  DASHBOARD_SAVED_OBJECT_TYPE,
} from '../../../../../../common/constants';
import { exportReferencedObjectsStrings } from '../../export_referenced_objects/_export_referenced_objects_strings';

type ExportedObject = ExportReferencedObjectsResponse['objects'][number];
type ExportProblem = ExportReferencedObjectsResponse['problems'][number];
type ExcludedObject = Pick<ExportedObject, 'type' | 'id'>;
/** The excluded objects, keyed by their file's download name; each change makes a new map. */
type Exclusions = ReadonlyMap<string, ExcludedObject>;

/** How long the selection must stay unchanged before the filtered export is requested. */
const FILTER_DELAY_MS = 400;

const NO_EXCLUSIONS: Exclusions = new Map();

interface DashboardExportJsonFlyoutProps<State extends object> {
  title: string;
  /** The saved dashboards to export; empty while the open dashboard has never been saved. */
  dashboardIds: string[];
  hasUnsavedChanges: boolean;
  /** The on-screen state, exported on its own while the dashboard has never been saved. */
  getExportJson: () => State;
  sanitizeDashboard: (
    state: State
  ) => Promise<{ data: object | undefined; warnings: readonly string[] }>;
  exportDashboards: (
    ids: string[],
    exclude?: readonly ExcludedObject[]
  ) => Promise<ExportReferencedObjectsResponse>;
  downloadExportJson: (filename: string, content: string) => void;
  closeFlyout: () => void;
  canOpenInConsole: boolean;
  useConsoleUrl?: UseConsoleUrl;
  titleId?: string;
}

const strings = {
  getExportFileTypeLabel: () =>
    i18n.translate('dashboard.exportJsonFiles.exportFileTypeLabel', {
      defaultMessage: 'Export file',
    }),
  getGenericErrorText: () =>
    i18n.translate('dashboard.exportJsonFiles.genericErrorText', {
      defaultMessage: 'Something went wrong. Try again, or check the Kibana server logs.',
    }),
  getUnsavedChangesProblem: () =>
    i18n.translate('dashboard.exportJsonFiles.unsavedChangesProblem', {
      defaultMessage: "This export uses the saved dashboard. Your unsaved changes aren't included.",
    }),
  getShowDetails: () =>
    i18n.translate('dashboard.exportJsonFiles.showProblemDetails', {
      defaultMessage: 'Show details',
    }),
  getHideDetails: () =>
    i18n.translate('dashboard.exportJsonFiles.hideProblemDetails', {
      defaultMessage: 'Hide details',
    }),
  getFilterErrorTitle: () =>
    i18n.translate('dashboard.exportJsonFiles.filterErrorTitle', {
      defaultMessage: "The export with your selection couldn't be prepared",
    }),
  getRetryLabel: () =>
    i18n.translate('dashboard.exportJsonFiles.retryFilterLabel', {
      defaultMessage: 'Retry',
    }),
};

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

const ProblemsBanner = ({
  problems,
  hasUnsavedChanges,
  getRootTitle,
  getTypeLabel,
  onDismiss,
}: {
  problems: readonly ExportProblem[];
  hasUnsavedChanges: boolean;
  getRootTitle: (id: string) => string;
  getTypeLabel: (type: string) => string;
  onDismiss: () => void;
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'dashboardExportJsonProblems' });
  const [isExpanded, setIsExpanded] = useState(false);
  const count = problems.length + (hasUnsavedChanges ? 1 : 0);
  return (
    <KbnWarningCallout
      title={exportReferencedObjectsStrings.getProblemsTitle(count)}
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
                    {exportReferencedObjectsStrings.getProblemText({
                      type: getTypeLabel(type),
                      id,
                      message,
                    })}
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

/** Export → JSON with referenced objects: the Export file and every object body it holds. */
export const DashboardExportJsonFlyout = <State extends object>({
  title,
  dashboardIds,
  hasUnsavedChanges,
  getExportJson,
  sanitizeDashboard,
  exportDashboards,
  downloadExportJson,
  closeFlyout,
  canOpenInConsole,
  useConsoleUrl,
  titleId,
}: DashboardExportJsonFlyoutProps<State>) => {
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
  // The export filtered by a selection, kept with the exclusions it was requested for.
  const [filtered, setFiltered] = useState<{
    exclusions: Exclusions;
    response?: ExportReferencedObjectsResponse;
    error?: string;
  }>();
  // Bumped by Retry to request the same selection again.
  const [filterAttempt, setFilterAttempt] = useState(0);

  // Once the selection stops changing, ask for the export without the excluded objects.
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
  }, [dashboardIds, exclusions, exportDashboards, filterAttempt]);

  const isFilterCurrent = filtered?.exclusions === exclusions;
  const filterError = isFilterCurrent ? filtered?.error : undefined;

  const getFileList = useCallback(
    (response: ExportReferencedObjectsResponse): ExportJsonFileList => {
      // Each object's preview comes from this unfiltered response, so excluded objects stay previewable.
      const { objects, api_paths: apiPaths, type_labels: typeLabels } = response;
      // The Export file follows the selection: the filtered response once it has arrived.
      const exportResponse =
        exclusions.size === 0 ? response : isFilterCurrent ? filtered?.response : undefined;
      // The banner keeps the latest problems while a new selection loads.
      const { problems } = exportResponse ?? filtered?.response ?? response;
      // The response labels every type it lists; the raw type is only a fallback.
      const getTypeLabel = (type: string) => typeLabels[type]?.singular ?? type;
      const rootIds = new Set(dashboardIds);
      const isRoot = ({ type, id }: ExcludedObject) =>
        type === DASHBOARD_SAVED_OBJECT_TYPE && rootIds.has(id);
      const roots = dashboardIds.flatMap(
        (id) =>
          objects.find(
            (object) => object.type === DASHBOARD_SAVED_OBJECT_TYPE && object.id === id
          ) ?? []
      );
      const referenced = objects.filter((object) => !isRoot(object));
      const types = [...new Set(referenced.map(({ type }) => type))].sort(
        compareTypes((type) => typeLabels[type]?.plural ?? type)
      );
      const referencedByName = new Map(
        referenced.map(({ type, id }) => [toDownloadName({ type, id }), { type, id }])
      );

      const toObjectFile = (object: ExportedObject): ExportJsonFile => {
        const { type, id, data } = object;
        const apiPath = apiPaths[type];
        const downloadName = toDownloadName(object);
        const isRootObject = isRoot(object);
        return {
          downloadName,
          title: getObjectTitle(object),
          typeLabel: getTypeLabel(type),
          content: toJson(data),
          consoleRequest: apiPath
            ? { method: 'PUT', path: `kbn:${apiPath}/${id}`, body: data }
            : undefined,
          groupId: isRootObject ? undefined : type,
          // Roots are always exported, so only referenced objects can be left out.
          isIncluded: isRootObject ? undefined : !exclusions.has(downloadName),
        };
      };

      // One root names the file; several share a generic name.
      const exportFileName = `${roots.length === 1 ? getObjectTitle(roots[0]) : 'export'}.json`;
      // The Export file leaves out the API paths and labels, so its shape is what `_import` takes.
      const exportFileContent = exportResponse
        ? toJson({ objects: exportResponse.objects, problems: exportResponse.problems })
        : '';
      const isExportFileLoading = exportResponse === undefined;
      const rootTitles = new Map(roots.map((root) => [root.id, getObjectTitle(root)]));

      return {
        files: [
          {
            downloadName: exportFileName,
            title: exportFileName,
            typeLabel: strings.getExportFileTypeLabel(),
            content: exportFileContent,
            consoleRequest: exportResponse
              ? {
                  method: 'POST',
                  path: `kbn:${DASHBOARD_API_PATH}/_import`,
                  body: { objects: exportResponse.objects },
                }
              : undefined,
            isLoading: isExportFileLoading,
          },
          ...roots.map(toObjectFile),
          ...types.flatMap((type) =>
            referenced
              .filter((object) => object.type === type)
              .map((object) => ({ object, objectTitle: getObjectTitle(object) }))
              .sort((a, b) => a.objectTitle.localeCompare(b.objectTitle))
              .map(({ object }) => toObjectFile(object))
          ),
        ],
        groups: types.map((type) => ({ id: type, label: typeLabels[type]?.plural ?? type })),
        document: {
          downloadName: exportFileName,
          content: exportFileContent,
          isLoading: isExportFileLoading,
        },
        onIncludedChange: (downloadNames, isIncluded) =>
          setExclusions((current) => {
            const next = new Map(current);
            downloadNames.forEach((downloadName) => {
              const object = referencedByName.get(downloadName);
              if (!object) return;
              if (isIncluded) next.delete(downloadName);
              else next.set(downloadName, object);
            });
            return next.size === 0 ? NO_EXCLUSIONS : next;
          }),
        renderBanner:
          problems.length > 0 || hasUnsavedChanges
            ? ({ onDismiss }) => (
                <ProblemsBanner
                  problems={problems}
                  hasUnsavedChanges={hasUnsavedChanges}
                  getRootTitle={(id) => rootTitles.get(id) ?? id}
                  getTypeLabel={getTypeLabel}
                  onDismiss={onDismiss}
                />
              )
            : undefined,
      };
    },
    [dashboardIds, exclusions, filtered, hasUnsavedChanges, isFilterCurrent]
  );

  const commonProps = {
    title,
    objectType: DASHBOARD_SAVED_OBJECT_TYPE,
    closeFlyout,
    dataTestSubjPrefix: 'dashboard',
    downloadExportJson,
    isTechnicalPreview: true,
    titleId,
  };

  if (dashboardIds.length === 0) {
    return (
      <ExportJsonFlyoutContent<State, object>
        {...commonProps}
        getExportJson={getExportJson}
        prepareExportJson={sanitizeDashboard}
        headerNotice={
          <KbnInfoCallout
            title={exportReferencedObjectsStrings.getUnsavedTitle()}
            text={exportReferencedObjectsStrings.getUnsavedText()}
            size="s"
            data-test-subj="dashboardExportJsonNeverSaved"
          />
        }
        openInConsole={{
          canShow: canOpenInConsole,
          getRequest: (jsonValue) => `POST kbn:${DASHBOARD_API_PATH}\n${jsonValue}`,
          useUrl: useConsoleUrl,
        }}
      />
    );
  }

  return (
    <ExportJsonFlyoutContent<{ ids: string[] }, ExportReferencedObjectsResponse>
      {...commonProps}
      getExportJson={getExportRequest}
      prepareExportJson={prepareExport}
      getFileList={getFileList}
      headerNotice={
        filterError ? (
          <KbnDangerCallout
            title={strings.getFilterErrorTitle()}
            text={filterError}
            size="s"
            actionProps={{
              primary: {
                children: strings.getRetryLabel(),
                onClick: () => {
                  setFiltered(undefined);
                  setFilterAttempt((attempt) => attempt + 1);
                },
              },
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
