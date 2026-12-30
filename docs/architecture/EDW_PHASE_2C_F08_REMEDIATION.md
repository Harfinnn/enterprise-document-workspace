# EDW Phase 2C — F-08 Remediation

**Status:** implemented as a source-level route-policy inventory and completeness regression test. Authorization guards and endpoint policies were not changed.

## Root cause

`RolesGuard` and `PermissionsGuard` intentionally allow handlers when their respective metadata is absent. This supports valid public, self-service, role-only, permission-only, and resource-scoped policies, but a missing decorator could otherwise go unnoticed. Changing the guards to default-deny without a complete route inventory could break legitimate routes and was outside the safe scope for this finding.

## Remediation

Added an explicit policy snapshot in `apps/api/src/authorization/route-policy-manifest.ts` and a completeness test in `apps/api/test/authorization-policy-completeness.spec.ts`. The test discovers controller classes through the imports reachable from `AppModule`, scans actual Nest HTTP handler metadata, and compares discovered route identity, method, path, effective handler/class role and permission metadata, guard declarations, and throttling metadata against the snapshot. It also rejects missing, stale, or duplicate manifest entries.

Every route has an explicit classification: public, credential-protected public, throttled public, token challenge, authenticated self-service, JWT plus role, JWT plus permission, JWT plus role and permission, or JWT plus permission and a resource-level policy. Public, role-only, and self-service exceptions carry a rationale; resource-scoped entries name their service policy. The test checks classification invariants and confirms the application's registered global guard list so an accidental global JWT guard is detected.

This is a reviewed snapshot, not automatic proof that a business policy is correct. Route/decorator changes must be reviewed and the manifest updated intentionally. Resource-level policies are documented as annotations in the manifest; this test does not execute every resource authorization path.

## Inventory result

The current test discovers 20 controller classes and 184 HTTP handlers through the `AppModule` module-import graph. All 184 have one corresponding manifest entry and pass the metadata/classification comparison. Route categories:

| Classification | Routes |
| --- | ---: |
| `PUBLIC` | 1 |
| `PUBLIC_CREDENTIAL` | 1 |
| `PUBLIC_THROTTLED` | 4 |
| `TOKEN_CHALLENGE` | 7 |
| `JWT_SELF_SERVICE` | 15 |
| `JWT_ROLE_ONLY` | 4 |
| `JWT_PERMISSION_ONLY` | 36 |
| `JWT_ROLE_AND_PERMISSION` | 41 |
| `JWT_PERMISSION_AND_RESOURCE_POLICY` | 75 |
| **Total** | **184** |

The explicit global guard inventory contains only `ThrottlerGuard`; authentication remains route/controller scoped. Existing guard behavior and route policies remain intact.

## Files changed

- `apps/api/src/authorization/route-policy-manifest.ts` — explicit route policy snapshot and category types.
- `apps/api/test/authorization-policy-completeness.spec.ts` — AppModule route discovery and completeness/policy regression checks.
- `docs/architecture/EDW_PHASE_2C_REMEDIATION_STATUS.md` — current F-08 status and remaining verification notes.

No controller, guard, role/permission policy, database mapping, seed, reconciliation, or migration was changed.

## Reconciliation (2026-12-28)

- The route-policy completeness test named above was absent from the working tree before this reconciliation; it has been restored at `apps/api/test/authorization-policy-completeness.spec.ts`.
- `ROUTE_POLICY_MANIFEST` was updated with 13 routes previously not covered: 2 `DocumentsController`, 1 `SignatureRequestController`, 3 `SigningWorkingCopyController`, and 7 `WatermarkController` routes. No controller, guard, role/permission policy, RBAC baseline, database mapping, seed, reconciliation, or migration was changed.
- Current validation: targeted route-policy test 7/7 passed; API unit tests 17/17 passed (3 test files); `oxlint --type-aware src/ test/` reported 0 errors with 12 pre-existing warnings outside the restored test; `nest build` passed.
- The earlier validation figures in this document were not re-executed in this working tree and are retained as historical context.

## Validation

- Route-policy completeness test: **5/5 passed** in its targeted run.
- Targeted regression batch (route-policy completeness plus frontend navigation/session, department lookup, document version access, and sharing policy): **39/39 passed across 6 test files**.
- Approval workflow department-scope regression: **2/2 passed** in a separate targeted run.
- Backend production TypeScript check (`tsc --noEmit -p tsconfig.build.json`): passed.
- A broader API `tsc --noEmit -p tsconfig.json` attempt did not pass because it includes test/frontend sources with pre-existing type/configuration errors, including version-access test fixture typing and frontend imports/JSX outside the API TypeScript configuration. This is not reported as a clean full-project typecheck.
- Several HTTP E2E suites were attempted. Their requests could not open loopback listeners in this sandbox (`connect EACCES 127.0.0.1:<port>`); those cases are environmental failures and are not claimed as passing.
- Backend build and `git diff --check` results are recorded in the completion report to the user.

## Residual risks and verification

- The test checks Nest module metadata reachable from `AppModule`, not a live HTTP application instance. E2E route execution remains subject to the sandbox loopback restriction.
- Resource policy labels are explicit audit notes, not automated verification of ownership, department, sharing, or workflow enforcement. Existing targeted tests cover selected F-01–F-07 behaviors, not every resource policy on all 184 endpoints.
- Classification and rationale require human review when a route changes; the snapshot can preserve a mistaken policy if updated without scrutiny.
- This work does not verify active database role-permission mappings or the previously deferred PostgreSQL concurrency behavior for F-02.

