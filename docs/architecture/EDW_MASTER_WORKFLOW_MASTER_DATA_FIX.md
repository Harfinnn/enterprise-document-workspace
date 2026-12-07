# EDW — Master Workflow Master Data Authorization Fix

**Status:** implemented in source; targeted tests and production builds passed. Active database permission mappings were not inspected or changed.

## Root cause

When DOCUMENT_CONTROL opened Master Workflow, the editor requested `GET /access-control/roles`. That route is an administration endpoint protected by `role.read`; it is intended for Role Management and returns role description, system status, user counts, permission counts, and timestamps. The workflow editor only needs approver role choices, so the request failed for DOCUMENT_CONTROL with 403 and, if granted `role.read`, would have returned unnecessary administration metadata.

The editor also used the general `GET /document-types` endpoint. It currently allowed DOCUMENT_CONTROL with `document-type.read` and returned document/workflow counts and administrative summary data. It did not cause the reported 403, but its response and permission were broader than the workflow dropdown needs. The existing F-06 department workflow endpoint was already correctly scoped and was retained.

## Policy and endpoint separation

| Endpoint | Purpose and response | Authorization |
| --- | --- | --- |
| `GET /access-control/roles` | Role Management directory with administration metadata | `role.read`; unchanged. DOCUMENT_CONTROL does not receive this permission from this fix. |
| `GET /access-control/workflow-role-options` | Approver options `{ id, code, name }`, filtered to roles that have `approval.execute` | IT_SUPERADMIN or DOCUMENT_CONTROL plus `approval.workflow.manage` |
| `GET /departments` | Department administration data | IT_SUPERADMIN plus `department.read`; unchanged from F-06 |
| `GET /departments/workflow-options` | Active department options `{ id, code, name }` | IT_SUPERADMIN or DOCUMENT_CONTROL plus `approval.workflow.manage`; existing F-06 endpoint reused |
| `GET /document-types` and `GET /document-types/:id` | Document Type administration | Restricted to IT_SUPERADMIN plus existing `document-type.*` endpoint permission. DOCUMENT_CONTROL is removed from the admin role guard and navigation. |
| `GET /document-types/workflow-options` | Active document-type options `{ id, code, name }` | IT_SUPERADMIN or DOCUMENT_CONTROL plus `approval.workflow.manage` |

Workflow role options include only roles with the existing `approval.execute` permission, the capability enforced by the approve operation. The response contains no role assignments, permission matrix, permission counts, user counts, descriptions, or system-role administration fields. Document type and department workflow responses contain no pagination summaries, counts, or administration metadata.

Master Workflow create, update, activate, and deactivate endpoints retain their existing `approval.workflow.manage` permission. `ApprovalsService` continues validating approver role IDs and checking that every `specificDepartmentId` names an active database department during create/update. No workflow DTO or service scope validation was weakened or removed.

## Frontend changes

`getWorkflowMasterData()` now calls the three purpose-specific option endpoints. It no longer calls `/access-control/roles` or pages through `/document-types`. Department Management still uses its existing administration path; it was not redirected to workflow options. Master Workflow navigation now requires both IT_SUPERADMIN or DOCUMENT_CONTROL and `approval.workflow.manage`. The Document Types administration menu is restricted to IT_SUPERADMIN.

## Files changed

- `apps/api/src/access-control/access-control.controller.ts` — added the workflow role-options route with explicit role and permission guards.
- `apps/api/src/access-control/access-control.service.ts` — selects only approver-eligible role identifiers and labels.
- `apps/api/src/documents-type/document-types.controller.ts` — added workflow options; restricted all administration routes to IT_SUPERADMIN while explicitly allowing IT_SUPERADMIN/DOCUMENT_CONTROL on the options route.
- `apps/api/src/documents-type/document-types.service.ts` — selects active document type identifiers and labels only.
- `apps/web/src/components/dashboard/approvals/master-workflow.service.ts` — switched to workflow role, department, and type option endpoints; removed the obsolete pagination helper.
- `apps/web/src/components/dashboard/dashboard.navigation.ts` — aligns Master Workflow and Document Types menu visibility with backend policy.
- `apps/api/src/authorization/route-policy-manifest.ts` — recorded the new routes and current effective Document Type route roles.
- `apps/api/test/master-workflow-master-data.spec.ts` — added service response/query and guard authorization tests.
- `apps/api/test/master-workflow-master-data-frontend.spec.ts` — verifies the editor requests only the three workflow options endpoints.
- `apps/api/test/frontend-navigation-policy.spec.ts` — verifies DOCUMENT_CONTROL sees Master Workflow but not Role Management or Document Types administration.
- `apps/api/test/authorization-policy-completeness.spec.ts` — updated route inventory count for the two new HTTP routes.
- `docs/architecture/EDW_MASTER_WORKFLOW_MASTER_DATA_FIX.md` — this report.

The F-06 department controller/service and the RBAC baseline were not changed. No `role.read` was added to DOCUMENT_CONTROL. DOCUMENT_CONTROL's existing `document-type.*` baseline entries remain in source, but the Document Types administration controller now requires the IT_SUPERADMIN role; the workflow options endpoint uses only `approval.workflow.manage`. No database, seed, reconciliation, or migration was run.

## Tests and validation

- Targeted backend/authorization/frontend tests: **24 passed across 4 test files**. They cover minimal query selections, approver role filtering, DOCUMENT_CONTROL and IT_SUPERADMIN access, denial without `approval.workflow.manage`, denial of Role Management and Document Type administration for DOCUMENT_CONTROL, frontend endpoint routing, navigation visibility, and route-policy completeness (117 routes across 11 controllers).
- Approval workflow department-scope regression: **2 passed**. The service rejects nonexistent/inactive `specificDepartmentId` values during create and update.
- Existing Department workflow-options HTTP E2E was attempted: **4 cases could not execute** because the sandbox blocks loopback requests (`connect EACCES 127.0.0.1:<port>`). This is an environment limitation; the HTTP E2E is not claimed as passing. The new targeted tests directly exercise controller metadata through the actual role/permission guards and service query.
- Backend production TypeScript check (`tsc --noEmit -p tsconfig.build.json`): passed.
- Backend build (`nest build`): passed.
- Frontend TypeScript check/build (`tsc -b && vite build`): passed. Vite reported a 749.16 kB minified JS chunk, above its 500 kB advisory threshold; build completed successfully.
- `git diff --check`: passed; Git emitted line-ending normalization warnings for other already-modified workspace files.

Targeted tests only were run; the full test suites are not claimed as passing.

## Remaining risks

- Active database mappings were not checked. DOCUMENT_CONTROL and IT_SUPERADMIN need effective `approval.workflow.manage` in the deployed database for the three workflow option endpoints and workflow operations. This source change does not automatically change database permissions.
- Role options are filtered by the role's `approval.execute` mapping. If deployed custom role-permission data differs from source baseline, the option list may differ accordingly.
- The department HTTP E2E is still unverified in this sandbox due loopback `EACCES`; run it in CI or an environment that permits local test HTTP connections.
- The change does not add permission-based eligibility validation to create/update DTO handling beyond the existing role-existence and department-active checks; only the workflow role options list is limited to roles with `approval.execute`. Runtime approval endpoints still enforce their existing approval permissions and assignment checks.

