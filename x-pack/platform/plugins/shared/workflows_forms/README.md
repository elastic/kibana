# Workflows Forms

The public, chromeless app that renders Workflow Forms. It loads on anonymous pages.

A workflow with a `form` trigger gets a secret URL, `/forms/{formLinkId}`. The link id holds the form saved object id and the form secret, so the URL shows no workflow or form id. A visitor without a Kibana session opens the URL, fills the form, and starts the workflow. The `workflowsManagement` plugin serves the form shell and the form API.

## Limits

A submission must stay inside these limits, for a workflow form and for the form of a `waitForInput` step. The form checks them before it sends, and the server checks them again.

- A string holds up to 10,000 characters. A larger `maxLength` on the field replaces this default.
- A list or an object holds up to 1,000 items.
- A value nests up to 8 levels.
- One submission holds up to 64 KB, in bytes. Text outside Latin script uses more than one byte for each character, so it holds fewer characters.
