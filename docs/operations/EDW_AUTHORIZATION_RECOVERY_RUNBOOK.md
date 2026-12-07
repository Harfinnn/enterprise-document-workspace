# EDW Authorization Recovery Runbook

## Purpose and guardrails

Use this procedure only when an incident has removed every active user's ability to manage access, or when a verified deployment issue prevents the normal permission-based recovery flow. This procedure does not create a hidden API bypass. Do not run `seed.ts`, `seed-superadmin.ts`, or `reconcile-rbac.ts` as a recovery action. Do not grant a broad administrator role or unrelated permissions as a shortcut.

The minimum recovery bundle is the union of these permissions across all roles on one active user:

- `role.read`
- `permission.read`
- `role.permission.assign`

At least one distinct active user must retain that effective bundle. A user with multiple roles is counted once. Normal Role Management still requires the endpoint's specific permissions and all existing resource and service checks.

## Approval and preparation

1. Open an incident/change record and record the reason, affected environment, operator, reviewer, and target account. Require a second authorized reviewer for production recovery.
2. Confirm the account belongs to the intended person and is active. Verify its identity through the organization's established identity process; do not activate an unverified account.
3. Take or confirm a recoverable database backup. Use a read-only session first to inspect the target user, role assignments, permission catalog rows, and current mappings. Confirm permission codes exist before preparing any write.
4. Prepare a narrowly scoped SQL change that adds only the missing recovery bundle to the selected existing role assigned to the account. If the account has no suitable role, have the incident reviewer approve a custom role and its assignment separately. Do not delete existing mappings as part of recovery.
5. Record the exact before and proposed after mappings in the incident record before applying the change.

## Apply the approved recovery change

Use the approved database change process for the environment, with a transaction, a bounded lock timeout, and the same transaction-scoped PostgreSQL advisory lock used by application writers (`pg_advisory_xact_lock(4543575, 1)`). If the lock cannot be acquired, abort and retry after investigating; do not bypass it. Use bound parameters and the actual quoted table/column names from the deployed Prisma schema.

Within that one transaction:

1. Acquire the advisory lock and set a short `lock_timeout`.
2. Re-read and lock the selected user, its active status, role assignments, selected role, and current permission mappings. Abort if any differ from the approved before-state.
3. Confirm the three permission catalog codes exist. Insert only missing `RolePermission` links for the approved role, preserving all existing links.
4. Insert an `AuditLog` entry in the same transaction. Use a null `actorUserId` only when no authenticated application actor is available, and include the operator and reviewer identities, incident/change ID, environment, target user and role, before/after permission codes, timestamp, and reason in metadata. Include the transaction outcome as `SUCCEEDED`.
5. Commit only after both the mapping and audit row succeed. On any error, roll back and record the failed attempt in the incident system; never report it as successful.

Do not copy and run an unreviewed SQL snippet. Table names and column names must be checked against the deployed schema, and the exact statements must be reviewed for the affected environment before execution.

## Verify and close

1. In a read-only query, verify the target account is active, the selected role is assigned to it, and the user's union of permissions contains all three recovery codes.
2. Verify the matching recovery audit entry, target IDs, incident reference, and before/after data.
3. Sign in as the recovered user and verify `/auth/me` returns the expected effective permissions. Verify the normal Access Control roles/catalog endpoints and the specific role-permission assignment flow through the application.
4. Confirm no unrelated role or permission was added. Record verification evidence and reviewer sign-off in the incident record.
5. If the approved mapping was temporary, remove it through normal Role Management after another active user retains the full bundle; retain the audit history.

## Failure handling

If the mapping or audit insert fails, the transaction must roll back. If the application remains unavailable, preserve incident evidence, use the established database change and approval process, and coordinate with the service owner. Do not disable guards, alter permission checks, edit tokens, or create an unaudited superuser mapping.
