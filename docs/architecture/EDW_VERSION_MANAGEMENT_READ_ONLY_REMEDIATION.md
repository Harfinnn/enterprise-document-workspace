# EDW — Version Management Read-Only Access for USER

**Status:** implemented and validated at source level. Active database permission mappings were not inspected or changed.

## Root cause

The USER system-role baseline already contains `document.version.read`, `document.read`, and `document.download`, but the frontend gate and Version Management component only accepted IT_SUPERADMIN, DOCUMENT_CONTROL, and DEPARTMENT_HEAD. The service also used the same hardcoded comparison-role check for `getVersionManagement()` as for Compare Version, so a USER with the correct read permission was denied.

The existing version upload endpoint used `document.upload`, which the USER baseline has for its existing document creation/upload workflow. Its service allowed the owner of a personal document to upload a revision. Therefore a USER could potentially submit a revision directly even though Version Management was meant to become read-only. The download handler also used `document.read` instead of the existing `document.download` capability, and the Mark Obsolete write endpoint used `document.read` as its decorator (with a separate Document Control service check).

## Policy applied

- USER with `document.version.read` can open Version Management. The backend independently checks the active role, document ownership/department/sharing scope, and the access of each version.
- The service returns all versions only to a principal with full document access. A recipient with access to selected versions receives only versions shared directly or through Share All. Existing per-version preview/download checks remain in place.
- USER can preview with `document.read` and download with `document.download`; both still require resource-level access to the requested version.
- USER-only principals do not receive Compare Version or the local View Details screen. The existing IT_SUPERADMIN, DOCUMENT_CONTROL, and DEPARTMENT_HEAD comparison policy is unchanged. A user with an additional authorized role continues to use the capabilities of that role and its effective permissions.
- Version uploads require the existing `document.version.upload` permission and the service rejects USER-only revision uploads. The USER baseline does not receive that write permission.
- Mark Obsolete requires the existing `document.update` permission at the endpoint, and the existing service restriction to DOCUMENT_CONTROL remains in force. Working Copy/edit routes continue requiring `document.update`; approval/publish checks were not relaxed.

## Endpoints and implementation checked

| Endpoint or operation | Policy after change |
| --- | --- |
| `GET /documents/:id/version-management` | `document.version.read`; active role allowlist now includes USER; service enforces document and per-version scope. |
| `GET /documents/:id/versions/:versionId/preview` | `document.read`; service checks access to the exact version. |
| `GET /documents/:id/versions/:versionId/download` | `document.download`; service checks access to the exact version and storage integrity. |
| `POST /documents/:id/revisions` | `document.version.upload`; USER-only revision upload is rejected in service policy. |
| `POST /documents/:id/versions/:versionId/obsolete` | `document.update`; service still restricts the operation to DOCUMENT_CONTROL. |
| `GET /documents/:id` | `document.read`; existing F-02 resource filtering continues to omit versions the caller cannot access. |
| Working Copy, edit-lock, and publication operations | Continue requiring `document.update`; existing ownership, lock, role, and workflow validations remain in place. |
| Compare Version endpoints | Continue requiring `document.version.read` plus existing service role checks; USER alone remains unable to compare. |
| View Details | Local Version Management UI state; hidden for USER-only sessions, including a manipulated `versionId` query parameter. |

## Files changed

- `apps/web/src/components/dashboard/dashboard.authorization.ts` — added role/permission-derived Version Management capabilities for read, compare, details, and read-only USER state.
- `apps/web/src/components/dashboard/version-management/VersionManagement.tsx` — enabled USER read-only entry, hid details/compare/write actions for USER-only sessions, and gates Preview and Download controls by their respective permissions.
- `apps/api/src/documents/documents.service.ts` — added a Version Management-specific read role check without widening Compare Version; rejected USER-only revision writes while retaining resource checks.
- `apps/api/src/documents/documents.controller.ts` — separated preview, download, version upload, and version update permissions.
- `apps/api/src/authorization/route-policy-manifest.ts` — synchronized the F-08 route-policy snapshot with the endpoint permission changes.
- `apps/api/test/documents-version-access.spec.ts` — added backend resource, role, permission decorator, guard, USER write-denial, and IT_SUPERADMIN coverage.
- `apps/api/test/frontend-navigation-policy.spec.ts` — added read-only USER and multiple-role capability coverage.
- `docs/architecture/EDW_VERSION_MANAGEMENT_READ_ONLY_REMEDIATION.md` — this report.

`apps/api/prisma/rbac-baseline.ts` was inspected but not changed: USER already has `document.version.read`, `document.read`, and `document.download`, and does not have `document.version.upload` or `document.update`. No database, seed, reconcile, migration, permission catalog, or historical F-05/F-08 report was changed.

## Tests and builds

- Targeted backend resource authorization, frontend authorization-policy/component rendering, and F-08 route-policy completeness tests: **28 tests passed in 3 test files**.
- Coverage includes USER-only history limited to the shared version, rejection of Compare Version for USER-only, exact-version access checks, USER upload rejection, actual `PermissionsGuard` evaluation of read and write permissions, and preserved IT_SUPERADMIN history access.
- Backend production TypeScript check (`tsc --noEmit -p tsconfig.build.json`): passed.
- Backend build (`nest build`): passed.
- Frontend build (`tsc -b && vite build`): passed. Vite emitted the existing large-chunk advisory for a 749.36 kB minified JS bundle; build completed successfully.
- `git diff --check`: passed. Git emitted line-ending normalization warnings for other already-modified files in the workspace.

These are targeted tests and builds; the full test suites were not run. No live PostgreSQL, active permission mapping, or HTTP E2E verification was performed.

## Remaining risks and operational notes

- The source baseline is not the active database mapping. This change does not automatically grant `document.version.read` to USER in a deployed database. Verify that USER has effective `document.version.read`, `document.read`, and `document.download` there, and does not receive `document.version.upload` or `document.update`, using the approved operational process.
- Existing USER baseline still contains `document.upload` for document creation/upload. Version revision upload now uses the separate existing `document.version.upload` permission; the source-only USER baseline does not contain it. Active custom mappings should be checked before deployment.
- Resource access tests use mocked Prisma. PostgreSQL-backed verification of the F-02 per-version sharing queries remains pending as previously recorded.
- HTTP E2E execution was not part of this validation; direct service/guard tests and route metadata completeness tests provide the reported evidence.

