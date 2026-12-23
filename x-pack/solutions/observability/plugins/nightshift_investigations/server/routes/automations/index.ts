/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { createAutomationRoute } from './create_automation';
export { listAutomationsRoute } from './list_automations';
export { getAutomationRoute } from './get_automation';
export { updateAutomationRoute } from './update_automation';
export { deleteAutomationRoute } from './delete_automation';
export { listAutomationRunsRoute } from './list_automation_runs';
export { runAutomationRoute } from './run_automation';
export { getAutomationRunActivityRoute } from './get_automation_run_activity';
export { getAutomationsRunCountsRoute } from './get_automations_run_counts';
export { repairAutomationRoute } from './repair_automation';
export { getAutomationsLastRunsRoute } from './get_automations_last_runs';
export { ensureDefaultSignificantEventsAutomationRoute } from './ensure_default_significant_events_automation';
