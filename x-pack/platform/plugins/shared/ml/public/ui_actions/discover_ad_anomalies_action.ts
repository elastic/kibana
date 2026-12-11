/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { asapScheduler, combineLatest, debounceTime, distinctUntilChanged } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type {
  ActionExecutionContext,
  UiActionsActionDefinition,
} from '@kbn/ui-actions-plugin/public';
import { DISCOVER_AD_ANOMALIES_ACTION, type DiscoverADAnomaliesContext } from '@kbn/ml-ui-actions';
import type { MlCoreSetup } from '../plugin';
import { checkPermissionAsync } from '../application/capabilities/check_capabilities';
import { HttpService } from '../application/services/http_service';

export function createDiscoverADAnomaliesAction(
  getStartServices: MlCoreSetup['getStartServices']
): UiActionsActionDefinition<DiscoverADAnomaliesContext> {
  return {
    id: 'discover-ad-anomalies-action',
    type: DISCOVER_AD_ANOMALIES_ACTION,
    getDisplayName: () =>
      i18n.translate('xpack.ml.actions.discoverADAnomalies', {
        defaultMessage: 'Show anomalies on the Discover chart',
      }),
    async execute(context: ActionExecutionContext<DiscoverADAnomaliesContext>) {
      const { indexPattern, timeRange, chartWidth, signal, onAnomalyRanges, onJobSelection } =
        context;

      const [
        [coreStart],
        { mlApiProvider },
        { loadAnomalyRanges },
        { getSelectedJobId$, getShowAnomalies$, setShowAnomalies, getResultsRefresh$ },
      ] = await Promise.all([
        getStartServices(),
        import('../application/services/ml_api_service'),
        import('./load_anomaly_ranges'),
        import('../application/components/job_suggestion/selected_job'),
      ]);

      const mlApi = mlApiProvider(new HttpService(coreStart.http));

      // The anomalies of the selected job are provided, and again each time another job, or none, is selected,
      // until the result is no longer needed
      let latestLoad = 0;
      // The bucket spans of the jobs, which don't change, so that loading the anomalies again only loads them
      const bucketSpanCache = new Map<string, number>();
      const provideAnomalyRanges = async (jobId: string | undefined, showAnomalies: boolean) => {
        const load = ++latestLoad;
        const ranges =
          jobId && showAnomalies
            ? await loadAnomalyRanges({ mlApi, jobId, timeRange, chartWidth, bucketSpanCache })
            : [];
        if (load === latestLoad && !signal?.aborted) {
          onAnomalyRanges(ranges);
        }
      };

      // One load runs at a time. The latest request waits for it, replacing any request which was already
      // waiting, so loading them again often, such as while a job runs, doesn't pile up requests.
      let isLoading = false;
      let nextLoad: [string | undefined, boolean] | undefined;
      const requestLoad = async (jobId: string | undefined, showAnomalies: boolean) => {
        nextLoad = [jobId, showAnomalies];
        if (isLoading) return;
        isLoading = true;
        while (nextLoad) {
          const [nextJobId, nextShowAnomalies] = nextLoad;
          nextLoad = undefined;
          await provideAnomalyRanges(nextJobId, nextShowAnomalies).catch(() => {});
        }
        isLoading = false;
      };

      await new Promise<void>((resolve) => {
        const selection$ = combineLatest([
          getSelectedJobId$(indexPattern),
          getShowAnomalies$(indexPattern),
        ]);
        // The chart is told of every change straight away, as it shows the selection
        const selectionSubscription = selection$.subscribe(([jobId, showAnomalies]) => {
          if (!signal?.aborted) {
            onJobSelection?.({
              jobId,
              showAnomalies,
              setShowAnomalies: (show) => setShowAnomalies(indexPattern, show),
            });
          }
        });
        // Selecting a job also shows its anomalies, which is one change rather than two, and
        // setting either to what it already is changes nothing, so neither loads them twice.
        // They are loaded again each time they are refreshed, such as while the job runs.
        const loadSubscription = combineLatest([selection$, getResultsRefresh$(indexPattern)])
          .pipe(
            debounceTime(0, asapScheduler),
            distinctUntilChanged(
              ([[prevJobId, prevShow], prevRefresh], [[jobId, show], refresh]) =>
                prevJobId === jobId && prevShow === show && prevRefresh === refresh
            )
          )
          .subscribe(([[jobId, showAnomalies]]) => {
            void requestLoad(jobId, showAnomalies);
          });
        const stop = () => {
          selectionSubscription.unsubscribe();
          loadSubscription.unsubscribe();
          resolve();
        };
        if (signal?.aborted) {
          stop();
        } else {
          signal?.addEventListener('abort', stop, { once: true });
        }
      });
    },
    async isCompatible({ indexPattern }: DiscoverADAnomaliesContext) {
      if (!indexPattern) return false;
      return checkPermissionAsync(getStartServices, 'canGetJobs');
    },
  };
}
