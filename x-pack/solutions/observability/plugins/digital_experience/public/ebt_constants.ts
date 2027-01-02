/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Click actions of Digital Experience that `EBT_CLICK_ACTIONS` from `@kbn/ebt-click` has no shared
 * name for; named after the user's intent, as that package asks.
 */
export const DIGITAL_EXPERIENCE_EBT_ACTIONS = {
  /** The user opens a filter's options. */
  OPEN_FILTER: 'openFilter',
  /** The user narrows the list, e.g. to one environment or source. */
  SET_FILTER: 'setFilter',
  /** The user applies a saved view of filters, query and percentile. */
  APPLY_VIEW: 'applyView',
  /** The user opens the list of saved views. */
  OPEN_VIEWS: 'openViews',
  /**
   * The user saves the filters, query and percentile as a view, or asks to save a view again, and
   * then confirms it.
   */
  SAVE_VIEW: 'saveView',
  /** The user keeps a saved view as it is, rather than saving the current filters in it. */
  CANCEL_UPDATE_VIEW: 'cancelUpdateView',
  /** The user asks to delete a saved view, and then confirms it. */
  DELETE_VIEW: 'deleteView',
  /** The user keeps a saved view they were about to delete. */
  CANCEL_DELETE_VIEW: 'cancelDeleteView',
  /** The user leaves a value out of the data, e.g. every Chrome page load. */
  EXCLUDE_FILTER_VALUE: 'excludeFilterValue',
  /** The user opens the list of columns to show or hide. */
  SELECT_COLUMNS: 'selectColumns',
  /** The user loads the list again after it failed. */
  RETRY_LOAD: 'retryLoad',
  /** The user sets up sessions, updates them, or turns them back on. */
  ENABLE_SESSIONS: 'enableSessions',
  /** The user asks to turn sessions off, and then confirms it. */
  DISABLE_SESSIONS: 'disableSessions',
  /** The user keeps sessions on after asking to turn them off. */
  CANCEL_DISABLE_SESSIONS: 'cancelDisableSessions',
  /** The user opens the session summaries settings. */
  OPEN_SESSIONS_SETTINGS: 'openSessionsSettings',
  /** The user saves the session summaries settings. */
  SAVE_SESSIONS_SETTINGS: 'saveSessionsSettings',
  /** The user changes a session summaries setting before saving it. */
  CHANGE_SESSIONS_SETTING: 'changeSessionsSetting',
  /** The user picks the default session summaries settings, from the Kibana configuration. */
  RESET_SESSIONS_SETTINGS: 'resetSessionsSettings',
  /** The user closes the session summaries settings without saving. */
  CANCEL_SESSIONS_SETTINGS: 'cancelSessionsSettings',
  /** The user opens the remote clusters settings. */
  OPEN_REMOTE_CLUSTERS_SETTINGS: 'openRemoteClustersSettings',
  /** The user saves the remote clusters settings. */
  SAVE_REMOTE_CLUSTERS_SETTINGS: 'saveRemoteClustersSettings',
  /** The user closes the remote clusters settings without saving. */
  CANCEL_REMOTE_CLUSTERS_SETTINGS: 'cancelRemoteClustersSettings',
  /** The user opens the sessions list narrowed to what they clicked, e.g. a browser. */
  VIEW_SESSIONS: 'viewSessions',
  /** The user opens the full list behind a summary, e.g. every error from the Overview. */
  VIEW_ALL: 'viewAll',
  /** The user opens a dashboard of an application from its Overview. */
  VIEW_DASHBOARD: 'viewDashboard',
  /** The user opens the details of a row in a flyout, e.g. a page of Top pages. */
  VIEW_DETAILS: 'viewDetails',
  /** The user closes the details of a row. */
  CLOSE_DETAILS: 'closeDetails',
  VIEW_ERRORS: 'viewErrors',
  /** The user saves a page's panels as a Kibana dashboard. */
  SAVE_AS_DASHBOARD: 'saveAsDashboard',
  /** The user opens a session's details. */
  VIEW_SESSION: 'viewSession',
  COPY_TRACE_ID: 'copyTraceId',
  COPY_ERROR_LINK: 'copyErrorLink',
  SELECT_TAB: 'selectTab',
  PLAY_REPLAY: 'playReplay',
  HIDE_REPLAY: 'hideReplay',
  /** The user copies a session's ID from the sessions list. */
  COPY_SESSION_ID: 'copySessionId',
  /** The user downloads what a table shows as a CSV file. */
  DOWNLOAD_CSV: 'downloadCsv',
  /** The user collapses or expands the sessions chart. */
  TOGGLE_SESSIONS_CHART: 'toggleSessionsChart',
  TOGGLE_SESSION_JOURNEY: 'toggleSessionJourney',
  /** The user goes back from a zoomed-in sessions chart to the range before. */
  CLEAR_CHART_ZOOM: 'clearChartZoom',
  /** The user jumps from the session timeline to one of its page visits. */
  SELECT_PAGE_VISIT: 'selectPageVisit',
  /** The user opens or closes a page visit of a session's journey. */
  TOGGLE_VISIT: 'toggleVisit',
  /** The user opens every page visit of a session's journey. */
  EXPAND_ALL_VISITS: 'expandAllVisits',
  /** The user closes every page visit of a session's journey. */
  COLLAPSE_ALL_VISITS: 'collapseAllVisits',
  /** The user opens just the page visits of a session's journey that have issues. */
  EXPAND_ISSUE_VISITS: 'expandIssueVisits',
  /** The user moves to the next or previous page visit with an issue. */
  STEP_ISSUE_VISIT: 'stepIssueVisit',
  /** The user jumps to the start or the end of a session's journey. */
  JUMP_IN_JOURNEY: 'jumpInJourney',
  /** The user leaves a session for the sessions list. */
  BACK_TO_SESSIONS: 'backToSessions',
  /** The user clears the list's search and filters. */
  CLEAR_FILTERS: 'clearFilters',
  TOGGLE_AUTO_APPLY: 'toggleAutoApply',
  /** The user closes the filters flyout without applying what they picked. */
  CANCEL_FILTERS: 'cancelFilters',
  /** The user opens the details of a request, an error or folded requests in a page visit. */
  EXPAND_ACTIVITY: 'expandActivity',
  /** The user leaves for the distributed trace of a request. */
  VIEW_TRACE: 'viewTrace',
  /** The user opens the menu of a row's request traces. */
  OPEN_TRACE_MENU: 'openTraceMenu',
  /** The user opens the raw events behind a page in Discover. */
  OPEN_IN_DISCOVER: 'openInDiscover',
  /** The user shows or hides the sessions list beside a session. */
  TOGGLE_SESSIONS_LIST: 'toggleSessionsList',
  /** The user turns the comparison with the previous period on or off. */
  TOGGLE_COMPARE: 'toggleCompare',
  /** The user opens a version of the application to compare it with the versions before it. */
  OPEN_VERSION_COMPARISON: 'openVersionComparison',
  /** The user picks what a version is compared with: the version before it, or all before it. */
  SELECT_VERSION_BASELINE: 'selectVersionBaseline',
  /** The user moves to another page of a list. */
  CHANGE_PAGE: 'changePage',
  /** The user moves to the previous or next issue of a mobile session's timeline. */
  STEP_ISSUE: 'stepIssue',
  /** The user lists more of the events of a long timeline. */
  SHOW_MORE: 'showMore',
  /** The user opens the flyout to schedule a report. */
  SCHEDULE_REPORT: 'scheduleReport',
  /** The user downloads a report as a PDF. */
  DOWNLOAD_REPORT_PDF: 'downloadReportPdf',
  /** The user opens the flyout to edit a scheduled report. */
  EDIT_SCHEDULED_REPORT: 'editScheduledReport',
  /** The user submits the schedule report form. */
  SAVE_SCHEDULED_REPORT: 'saveScheduledReport',
  /** The user closes the schedule report form without saving. */
  CANCEL_SCHEDULED_REPORT: 'cancelScheduledReport',
  /** The user navigates to Stack Management Connectors to configure email delivery. */
  OPEN_CONNECTORS: 'openConnectors',
  /** The user starts creating a connector to deliver a scheduled report through. */
  CREATE_CONNECTOR: 'createConnector',
  /** The user opens the Create alert flyout from a page's header. */
  CREATE_ALERT: 'createAlert',
  /** The user opens the Create SLO flyout from a page's header. */
  CREATE_SLO: 'createSlo',
  /** The user takes the SLO of a template on to the SLO plugin's editor, before creating it. */
  OPEN_SLO_EDITOR: 'openSloEditor',
  /** The user picks a step of a funnel, or what it lost, to see the sessions behind it. */
  SELECT_FUNNEL_STEP: 'selectFunnelStep',
  /** The user picks a place in a journey, e.g. a page, to see the sessions that went through it. */
  SELECT_JOURNEY_NODE: 'selectJourneyNode',
  /** The user zooms a journey in or out, or fits all of it in view. */
  ZOOM_JOURNEY: 'zoomJourney',
  CONFIGURE_JOURNEY: 'configureJourney',
  /** The user opens how a score or a rating is calculated. */
  VIEW_EXPLANATION: 'viewExplanation',
  /** The user opens the form to set the application's Apdex target. */
  EDIT_APDEX_THRESHOLD: 'editApdexThreshold',
  /** The user saves the application's Apdex target. */
  SAVE_APDEX_THRESHOLD: 'saveApdexThreshold',
  /** The user sets the application's Apdex target back to the default. */
  RESET_APDEX_THRESHOLD: 'resetApdexThreshold',
} as const;

/*
 * Clicks already carry the app in their `applicationId` context (`digital_experience`), so element
 * names don't repeat it.
 */

/** Elements that more than one page shows. */
export const DIGITAL_EXPERIENCE_EBT_ELEMENTS = {
  TRACE_ID: 'traceId',
  OPEN_TRACE_IN_APM: 'openTraceInApm',
  ENVIRONMENT_FILTER: 'environmentFilter',
  INSTRUMENTATION_DOCS_LINK: 'instrumentationDocsLink',
  /** The bar of a step of a funnel chart. */
  FUNNEL_STEP: 'funnelStep',
  /** What a step of a funnel chart lost since the step before it. */
  FUNNEL_DROPOFF: 'funnelDropoff',
  /** A card of a journey chart. */
  JOURNEY_NODE: 'journeyNode',
  /** The card of a journey chart's sessions that went on, which reveals more steps. */
  JOURNEY_CONTINUES: 'journeyContinues',
  JOURNEY_ZOOM_IN: 'journeyZoomIn',
  JOURNEY_ZOOM_OUT: 'journeyZoomOut',
  JOURNEY_FIT_VIEW: 'journeyFitView',
  JOURNEY_FULL_SCREEN: 'journeyFullScreen',
  WEB_RATING_INFO: 'webRatingInfo',
  MOBILE_RATING_INFO: 'mobileRatingInfo',
  EXPERIENCE_SCORE_INFO: 'experienceScoreInfo',
} as const;

export const MOBILE_APPLICATION_EBT_ELEMENTS = {
  RELEASE_FILTER: 'mobileReleaseFilter',
  OS_FILTER: 'mobileOsFilter',
  OS_VERSION_FILTER: 'mobileOsVersionFilter',
  NETWORK_FILTER: 'mobileNetworkFilter',
  DEVICE_FILTER: 'mobileDeviceFilter',
  COUNTRY_FILTER: 'mobileCountryFilter',
  SCREEN_FILTER: 'mobileScreenFilter',
  RETRY: 'mobileRetry',
  ALL_FILTERS: 'mobileAllFilters',
  ALL_FILTERS_APPLY: 'mobileAllFiltersApply',
  ALL_FILTERS_CANCEL: 'mobileAllFiltersCancel',
  ALL_FILTERS_RESET: 'mobileAllFiltersReset',
  CLEAR_FILTERS: 'mobileClearFilters',
  COMPARE_TOGGLE: 'mobileCompareToggle',
} as const;

export const MOBILE_CRASHES_EBT_ELEMENTS = {
  RETRY: 'mobileCrashesRetry',
  CRASH_GROUP: 'mobileCrashGroup',
  OPEN_SESSION: 'mobileCrashOpenSession',
  KIND_TOGGLE: 'mobileCrashKindToggle',
  REPLAY: 'mobileCrashReplay',
} as const;

/** The mobile Sessions tab, and a mobile session's page with its timeline. */
export const MOBILE_SESSIONS_EBT_ELEMENTS = {
  ALL_SESSIONS_TILE: 'mobileSessionsAllSessionsTile',
  CRASHES_FILTER: 'mobileSessionsCrashesFilter',
  FREEZES_FILTER: 'mobileSessionsFreezesFilter',
  ERRORS_FILTER: 'mobileSessionsErrorsFilter',
  FAILED_REQUESTS_FILTER: 'mobileSessionsFailedRequestsFilter',
  DURATION_FILTER: 'mobileSessionsDurationFilter',
  EXPERIENCE_FILTER: 'mobileSessionsExperienceFilter',
  RESET_FILTERS: 'mobileSessionsResetFilters',
  COPY_SESSION_ID: 'mobileSessionsCopySessionId',
  SESSION_LINK: 'mobileSessionsSessionLink',
  BACK_TO_SESSIONS: 'mobileSessionBackToSessions',
  OPEN_IN_DISCOVER: 'mobileSessionOpenInDiscover',
  COPY_INSTALL_ID: 'mobileSessionCopyInstallId',
  COPY_BUILD_ID: 'mobileSessionCopyBuildId',
  TIMELINE_KIND_FILTER: 'mobileSessionTimelineKindFilter',
  TIMELINE_JUMP_TO_CRASH: 'mobileSessionTimelineJumpToCrash',
  TIMELINE_PREVIOUS_ISSUE: 'mobileSessionTimelinePreviousIssue',
  TIMELINE_NEXT_ISSUE: 'mobileSessionTimelineNextIssue',
  TIMELINE_CLEAR_FILTERS: 'mobileSessionTimelineClearFilters',
  TIMELINE_EVENT: 'mobileSessionTimelineEvent',
  TIMELINE_SHOW_MORE: 'mobileSessionTimelineShowMore',
  TIMELINE_TRACE: 'mobileSessionTimelineTrace',
} as const;

export const MOBILE_NETWORK_EBT_ELEMENTS = {
  RETRY: 'mobileNetworkRetry',
} as const;

export const APPLICATIONS_LIST_EBT_ELEMENTS = {
  APPLICATION_LINK: 'applicationLink',
  DOCS_LINK: 'applicationsDocsLink',
  CLASSIC_DATA_HINT: 'classicDataHint',
  SOURCE_FILTER: 'sourceFilter',
  PLATFORM_FILTER: 'platformFilter',
  COLUMN_SELECTOR: 'columnSelector',
  RETRY: 'applicationsRetry',
  SHOW_ALL_ENVIRONMENTS: 'showAllEnvironments',
  ENABLE_SESSIONS: 'applicationsEnableSessions',
} as const;

export const SLOS_EBT_ELEMENTS = {
  CHIP_BREACH_LINK: 'sloChipBreachLink',
  CHIP_CREATE: 'sloChipCreate',
  EDIT_IN_SLO_EDITOR: 'sloEditInEditor',
} as const;

export const APPLICATION_OVERVIEW_EBT_ELEMENTS = {
  RETRY: 'overviewRetry',
  KPIS_RETRY: 'overviewKpisRetry',
  USAGE_RETRY: 'overviewUsageRetry',
  BROWSER_SESSIONS_LINK: 'overviewBrowserSessionsLink',
  OS_SESSIONS_LINK: 'overviewOsSessionsLink',
  DEVICE_SESSIONS_LINK: 'overviewDeviceSessionsLink',
  COUNTRY_SESSIONS_LINK: 'overviewCountrySessionsLink',
  FRUSTRATION_SESSIONS_LINK: 'overviewFrustrationSessionsLink',
  ENTRY_PAGE_SESSIONS_LINK: 'overviewEntryPageSessionsLink',
  FAILED_REQUEST_PAGE_SESSIONS_LINK: 'overviewFailedRequestPageSessionsLink',
  EXIT_PAGE_SESSIONS_LINK: 'overviewExitPageSessionsLink',
  VERSIONS_RETRY: 'overviewVersionsRetry',
  VERSIONS_DASHBOARD_LINK: 'overviewVersionsDashboardLink',
  PAGE_DETAILS_OPEN: 'overviewPageDetailsOpen',
  PAGE_DETAILS_CLOSE: 'overviewPageDetailsClose',
  PAGE_DETAILS_RETRY: 'overviewPageDetailsRetry',
  PAGE_DETAILS_FILTER: 'overviewPageDetailsFilter',
  PAGE_DETAILS_SEGMENT_FILTER: 'overviewPageDetailsSegmentFilter',
  PAGE_DETAILS_VIEWED_SESSIONS: 'overviewPageDetailsViewedSessions',
  PAGE_DETAILS_STARTED_SESSIONS: 'overviewPageDetailsStartedSessions',
  PAGE_DETAILS_FAILED_REQUEST_SESSIONS: 'overviewPageDetailsFailedRequestSessions',
  PAGE_DETAILS_EXIT_SESSIONS: 'overviewPageDetailsExitSessions',
  PAGE_DETAILS_ERRORS: 'overviewPageDetailsErrors',
  VERSION_COMPARISON_LINK: 'overviewVersionComparisonLink',
  VERSION_COMPARISON_RETRY: 'overviewVersionComparisonRetry',
  VERSION_COMPARISON_DASHBOARD_LINK: 'overviewVersionComparisonDashboardLink',
  VERSION_ERRORS_LINK: 'overviewVersionErrorsLink',
  VERSION_SESSIONS_LINK: 'overviewVersionSessionsLink',
  VERSION_ERROR_GROUP_LINK: 'overviewVersionErrorGroupLink',
  VERSION_BASELINE: 'overviewVersionBaseline',
  DISCOVER_LINK: 'overviewDiscoverLink',
  FRUSTRATION_DASHBOARD_LINK: 'overviewFrustrationDashboardLink',
  BROWSER_FILTER: 'overviewBrowserFilter',
  OS_FILTER: 'overviewOsFilter',
  DEVICE_FILTER: 'overviewDeviceFilter',
  COUNTRY_FILTER: 'overviewCountryFilter',
  SAVED_VIEWS: 'overviewSavedViews',
  SAVED_VIEW_UPDATE: 'overviewSavedViewUpdate',
  SAVED_VIEW_UPDATE_CONFIRM: 'overviewSavedViewUpdateConfirm',
  SAVED_VIEW_DELETE: 'overviewSavedViewDelete',
  SAVED_VIEW_DELETE_CONFIRM: 'overviewSavedViewDeleteConfirm',
  APP_VERSION_FILTER: 'overviewAppVersionFilter',
  PAGE_FILTER: 'overviewPageFilter',
  PAGE_CONTAINS_FILTER: 'overviewPageContainsFilter',
  ALL_FILTERS: 'overviewAllFilters',
  ALL_FILTERS_APPLY: 'overviewAllFiltersApply',
  ALL_FILTERS_CANCEL: 'overviewAllFiltersCancel',
  ALL_FILTERS_RESET: 'overviewAllFiltersReset',
  CLEAR_FILTERS: 'overviewClearFilters',
  PERCENTILE: 'overviewPercentile',
  APDEX_THRESHOLD_EDIT: 'overviewApdexThresholdEdit',
  APDEX_THRESHOLD_SAVE: 'overviewApdexThresholdSave',
  APDEX_THRESHOLD_RESET: 'overviewApdexThresholdReset',
} as const;

export const FRUSTRATION_EBT_ELEMENTS = {
  USAGE_RETRY: 'frustrationUsageRetry',
} as const;

export const ERRORS_EBT_ELEMENTS = {
  RETRY: 'errorsRetry',
  ERROR: 'errorsError',
  SAMPLE_SESSION: 'errorsSampleSession',
  RETRY_DETAILS: 'errorsRetryDetails',
  RETRY_OCCURRENCE: 'errorsRetryOccurrence',
  OVERVIEW_TAB: 'errorsOverviewTab',
  OCCURRENCES_TAB: 'errorsOccurrencesTab',
  OCCURRENCE_STEP: 'errorsOccurrenceStep',
  OCCURRENCE_REPLAY: 'errorsOccurrenceReplay',
  OCCURRENCE_TRACE: 'errorsOccurrenceTrace',
  OCCURRENCE_SESSION: 'errorsOccurrenceSession',
  COPY_LINK: 'errorsCopyLink',
  CLEAR_SELECTION: 'errorsClearSelection',
  VIEW_ALL: 'errorsViewAll',
  ERROR_TYPE_FILTER: 'errorsTypeFilter',
  ALL_FILTERS: 'errorsAllFilters',
  ALL_FILTERS_APPLY: 'errorsAllFiltersApply',
  ALL_FILTERS_CANCEL: 'errorsAllFiltersCancel',
  ALL_FILTERS_RESET: 'errorsAllFiltersReset',
  CLEAR_FILTERS: 'errorsClearFilters',
} as const;

export const REPORTS_EBT_ELEMENTS = {
  SCORECARD_RETRY: 'reportsScorecardRetry',
  SCORECARD_SCHEDULE: 'reportsScorecardSchedule',
  SCORECARD_DOWNLOAD_PDF: 'reportsScorecardDownloadPdf',
  SCHEDULED_REPORT_CREATE: 'reportsScheduledReportCreate',
  SCHEDULED_REPORT_EDIT: 'reportsScheduledReportEdit',
  SCHEDULED_REPORTS_RETRY: 'reportsScheduledReportsRetry',
  SCHEDULED_REPORTS_REFRESH: 'reportsScheduledReportsRefresh',
  SCHEDULED_REPORT_CONNECTORS_RETRY: 'reportsScheduledReportConnectorsRetry',
  SCHEDULED_REPORT_CONNECTORS_OPEN: 'reportsScheduledReportConnectorsOpen',
  SCHEDULED_REPORT_CONNECTOR_CREATE: 'reportsScheduledReportConnectorCreate',
  SCHEDULED_REPORT_CONNECTORS_REFRESH: 'reportsScheduledReportConnectorsRefresh',
  SCHEDULED_REPORT_CANCEL: 'reportsScheduledReportCancel',
  SCHEDULED_REPORT_SAVE: 'reportsScheduledReportSave',
} as const;

export const JOURNEYS_EBT_ELEMENTS = {
  RETRY: 'journeysRetry',
  SIGNALS_RETRY: 'journeysSignalsRetry',
  STEPS: 'journeysSteps',
  STEP_ERRORS: 'journeysStepErrors',
  STEP_TARGET: 'journeysStepTarget',
  STEP_NARROW: 'journeysStepNarrow',
  STEP_WATCH: 'journeysStepWatch',
  STEP_WATCH_ERRORS: 'journeysStepWatchErrors',
  STEP_WATCH_FAILED_REQUESTS: 'journeysStepWatchFailedRequests',
  STEP_WATCH_FAILED_REQUEST: 'journeysStepWatchFailedRequest',
  STEP_NETWORK: 'journeysStepNetwork',
  STEP_WATCH_FRUSTRATION: 'journeysStepWatchFrustration',
  STEP_WATCH_ERROR: 'journeysStepWatchError',
  STEP_WATCH_TARGET: 'journeysStepWatchTarget',
  STEP_NEIGHBOR: 'journeysStepNeighbor',
  CLEAR_NARROWING: 'journeysClearNarrowing',
  PROBLEM_PATHS_TAB: 'journeysProblemPathsTab',
  PROBLEM_PATH_ROW: 'journeysProblemPathRow',
  MOVES_TAB: 'journeysMovesTab',
  MOVE_ROW: 'journeysMoveRow',
  MOVES_BOUNDARY_FILTER: 'journeysMovesBoundaryFilter',
  MOVES_COLUMN_FILTER: 'journeysMovesColumnFilter',
  MOVES_WENT_BACK_FILTER: 'journeysMovesWentBackFilter',
  MOVES_DOWNLOAD: 'journeysMovesDownload',
  OPTIONS: 'journeysOptions',
  COMPARE: 'journeysCompare',
  ALL_FILTERS: 'journeysAllFilters',
  ALL_FILTERS_APPLY: 'journeysAllFiltersApply',
  ALL_FILTERS_CANCEL: 'journeysAllFiltersCancel',
  ALL_FILTERS_RESET: 'journeysAllFiltersReset',
  CLEAR_FILTERS: 'journeysClearFilters',
} as const;

export const NETWORK_EBT_ELEMENTS = {
  RETRY: 'networkRetry',
  METHOD_FILTER: 'networkMethodFilter',
  STATUS_CODE_FILTER: 'networkStatusCodeFilter',
  DOMAIN_FILTER: 'networkDomainFilter',
  REQUEST_URL_FILTER: 'networkRequestUrlFilter',
  ALL_FILTERS: 'networkAllFilters',
  ALL_FILTERS_APPLY: 'networkAllFiltersApply',
  ALL_FILTERS_CANCEL: 'networkAllFiltersCancel',
  ALL_FILTERS_RESET: 'networkAllFiltersReset',
  CLEAR_FILTERS: 'networkClearFilters',
  RENDER_BLOCKING_FILTER: 'networkRenderBlockingFilter',
  TRACE_LINK: 'networkTraceLink',
  TRACE_DISCOVER_LINK: 'networkTraceDiscoverLink',
  TRACE_MENU: 'networkTraceMenu',
} as const;

export const SESSIONS_EBT_ELEMENTS = {
  ENABLE: 'sessionsEnable',
  UPDATE: 'sessionsUpdate',
  TURN_ON: 'sessionsTurnOn',
  TURN_OFF: 'sessionsTurnOff',
  TURN_OFF_CONFIRM: 'sessionsTurnOffConfirm',
  TURN_OFF_CANCEL: 'sessionsTurnOffCancel',
  RETRY: 'sessionsRetry',
  SESSION_RETRY: 'sessionRetry',
  SESSION_LINK: 'sessionLink',
  JOURNEY_TOGGLE: 'sessionJourneyToggle',
  CLEAR_ISSUES: 'sessionsClearIssueFilters',
  ERRORS_FILTER: 'sessionsErrorsFilter',
  FAILED_REQUESTS_FILTER: 'sessionsFailedRequestsFilter',
  FRUSTRATION_FILTER: 'sessionsFrustrationFilter',
  REPLAY_FILTER: 'sessionsReplayFilter',
  PLAY_REPLAY_BUTTON: 'sessionsPlayReplayButton',
  RAIL_PLAY_REPLAY_BUTTON: 'sessionsRailPlayReplayButton',
  WITHOUT_USER_FILTER: 'sessionsWithoutUserFilter',
  FRUSTRATION_TARGET_FILTER: 'sessionsFrustrationTargetFilter',
  FRUSTRATION_PAGE_FILTER: 'sessionsFrustrationPageFilter',
  VISITED_PAGE_FILTER: 'sessionsVisitedPageFilter',
  FAILED_REQUEST_PAGE_FILTER: 'sessionsFailedRequestPageFilter',
  EXIT_PAGE_FILTER: 'sessionsExitPageFilter',
  SESSION_IDS_FILTER: 'sessionsSessionIdsFilter',
  DURATION_FILTER: 'sessionsDurationFilter',
  EXPERIENCE_FILTER: 'sessionsExperienceFilter',
  BROWSER_FILTER: 'sessionsBrowserFilter',
  OS_FILTER: 'sessionsOsFilter',
  DEVICE_FILTER: 'sessionsDeviceFilter',
  COUNTRY_FILTER: 'sessionsCountryFilter',
  APP_VERSION_FILTER: 'sessionsAppVersionFilter',
  ENTRY_PAGE_FILTER: 'sessionsEntryPageFilter',
  ALL_FILTERS: 'sessionsAllFilters',
  ALL_FILTERS_APPLY: 'sessionsAllFiltersApply',
  ALL_FILTERS_CANCEL: 'sessionsAllFiltersCancel',
  ALL_FILTERS_RESET: 'sessionsAllFiltersReset',
  CLEAR_FILTERS: 'sessionsClearFilters',
  WATERFALL_PAGE: 'sessionWaterfallPage',
  VISIT_TOGGLE: 'sessionVisitToggle',
  JOURNEY_TOOLBAR: 'sessionJourneyToolbar',
  DOCS_LINK: 'sessionsDocsLink',
  COLUMN_SELECTOR: 'sessionsColumnSelector',
  CHART_TOGGLE: 'sessionsChartToggle',
  CHART_RETRY: 'sessionsChartRetry',
  CLEAR_ZOOM: 'sessionsClearZoom',
  COPY_SESSION_ID: 'sessionsCopySessionId',
  SESSION_NOT_FOUND_BACK: 'sessionNotFoundBack',
  ACTIVITY_KIND_FILTER: 'sessionActivityKindFilter',
  ACTIVITY_SEARCH: 'sessionActivitySearch',
  ACTIVITY_ROW: 'sessionActivityRow',
  ACTIVITY_SHOW_ALL: 'sessionActivityShowAll',
  TRACE_LINK: 'sessionTraceLink',
  TRACE_DISCOVER_LINK: 'sessionTraceDiscoverLink',
  RAIL_SESSION: 'sessionsRailSession',
  RAIL_HIDE: 'sessionsRailHide',
  RAIL_EDIT_FILTERS: 'sessionsRailEditFilters',
  RAIL_PAGE: 'sessionsRailPage',
  LAGGING_SETTINGS: 'sessionsLaggingSettings',
  SETTINGS_SAVE: 'sessionsSettingsSave',
  SETTINGS_CANCEL: 'sessionsSettingsCancel',
  SETTINGS_DEFAULTS: 'sessionsSettingsDefaults',
  SETTINGS_FREQUENCY: 'sessionsSettingsFrequency',
  SETTINGS_CONCURRENCY: 'sessionsSettingsConcurrency',
  SETTINGS_RETRY: 'sessionsSettingsRetry',
} as const;

/** The elements of the remote clusters settings. */
export const REMOTE_CLUSTERS_EBT_ELEMENTS = {
  SETTINGS_SAVE: 'remoteClustersSettingsSave',
  SETTINGS_CANCEL: 'remoteClustersSettingsCancel',
  SETTINGS_RETRY: 'remoteClustersSettingsRetry',
} as const;
