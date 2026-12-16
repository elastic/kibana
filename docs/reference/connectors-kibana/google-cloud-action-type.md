---
navigation_title: Google Cloud
type: reference
description: Call Google Cloud management APIs from a workflow in one configured project.
applies_to:
  stack: preview
  serverless: preview
---

# Google Cloud connector [google-cloud-action-type]

Use `google_cloud.request` when a dedicated connector doesn't offer the operation you need. The action can change or delete resources.

You can use this connector in **Workflows** only.

## Configure and test the connection

In **{{stack-manage-app}} > {{connectors-ui}}**, create a **Google Cloud** connector. Enter the target project ID (not the project number). Use a separate connector and service account per project and access level.

Select **Google Cloud service account** and upload the service account JSON key as a connector secret. Kibana exchanges a signed assertion for a short-lived access token with the `https://www.googleapis.com/auth/cloud-platform` scope. Google IAM determines actual permissions. A manually supplied bearer token is for temporary testing only; Kibana doesn't refresh it.

Enable the Cloud Resource Manager API and any APIs you use. Allow outbound HTTPS to `oauth2.googleapis.com`, `cloudresourcemanager.googleapis.com` and the selected API hosts. **Test** reads the configured project and verifies its ID and active state. It requires `resourcemanager.projects.get` and doesn't verify access to other services.

## Request

For example, to read the configured project `lab-project`:

```yaml
- name: get_project
  type: google_cloud.request
  connector-id: YOUR_CONNECTOR_ID
  with:
    service: resourceManager
    method: GET
    path: /projects/lab-project
    query:
      fields: projectId,state
```

`path` starts with `/projects/` followed by the exact configured project ID, except for Storage. Do not supply a URL, API version, or query string. Select one `service`:

- `resourceManager`: `cloudresourcemanager.googleapis.com/v3`.
- `compute`: `compute.googleapis.com/compute/v1`.
- `iam`: `iam.googleapis.com/v1`. Service account key creation is excluded.
- `logging`: `logging.googleapis.com/v2`.
- `secretManager`: `secretmanager.googleapis.com/v1`. Only GET requests for secret and version metadata are supported.
- `storage`: `storage.googleapis.com/storage/v1`. Use `/b` to list or create buckets. Kibana supplies the project. For `/b/BUCKET` and `/b/BUCKET/iam`, Kibana checks the bucket's project number before dispatch. This requires `storage.buckets.get` in addition to the requested operation's permission. Object data isn't supported.

`method` defaults to `GET`. `POST`, `PUT`, and `PATCH` accept a JSON object in `body` up to 256 KiB. `DELETE` takes no body. Use `query` for up to 32 scalar parameters. Pass pagination tokens explicitly.

The result includes `status`, the content type and filtered `data` (5 MiB response limit). HTTP errors fail the step without exposing the vendor error body. For asynchronous operations, check the returned operation's final status and error before treating the change as complete.

Project checks constrain the primary request target, not every resource referenced by an API in a body. Enforce least privilege with IAM. Workflow history can contain inputs and outputs. Known sensitive fields are filtered, but arbitrary text can contain secrets. Never pass credentials in workflow inputs or request sensitive content.
