\# EDW — Engineering Instructions



\## 1. Project Identity



EDW (Enterprise Document Workspace) is a production-oriented enterprise document management and workflow platform.



The system consists of:

\- React + TypeScript web application.

\- NestJS + TypeScript API.

\- PostgreSQL database using Prisma ORM.

\- OpenDoc document processing engine written in Rust with WASM integration.

\- Redis, BullMQ, and Socket.IO for asynchronous processing and realtime communication.



This repository is a monorepo. All components are maintained within one Git repository.



\## 2. Primary Engineering Principles



Apply these principles to every task:



1\. Understand before modifying.

2\. Preserve existing working behavior.

3\. Prioritize correctness, security, and data integrity.

4\. Follow existing architectural patterns unless there is a justified reason to change them.

5\. Prefer small, focused, reviewable changes.

6\. Test behavior, not merely implementation details.

7\. Document important architectural and business logic changes.

8\. Never claim successful verification without actual test results.



Do not introduce unnecessary abstractions, dependencies, frameworks, or architectural changes.



\## 3. Repository Structure



\### apps/api

NestJS backend application.



Main responsibilities:

\- Authentication and registration.

\- User, department, role, and permission management.

\- Document management and versioning.

\- Approval workflows.

\- Signature management and verification.

\- Watermark processing.

\- Notifications and audit logging.

\- Background processing and transactional outbox.



\### apps/web

React frontend application.



Main responsibilities:

\- Authentication and account management.

\- Dashboard and workspace interfaces.

\- Document management.

\- Approval and signature workflows.

\- User and access management.

\- Notifications, monitoring, and reporting.

\- Public document and signature verification.



\### opendoc

Rust-based document engine and supporting applications.



Includes:

\- Document model and layout.

\- DOCX import and export.

\- PDF rendering and processing.

\- OOXML and ODF support.

\- RTF support.

\- WASM integration.

\- Viewer and editor applications.



OpenDoc is a critical document-processing component. Changes to parsing, layout, rendering, import, export, or serialization require particular care.



\### docs

Architecture documentation, operational procedures, technical decisions, and project references.



\### infrastructure

Infrastructure configuration, including Redis Docker configuration.



\## 4. Instruction Hierarchy



Before working:

\- Read this root AGENTS.md.

\- Read relevant nested AGENTS.md files.

\- Follow module-specific documentation.

\- Inspect existing implementations and tests.



Important nested instructions:



\- apps/api/AGENTS.md

\- opendoc/AGENTS.md

\- opendoc/CLAUDE.md where applicable



More specific instructions supplement this document.



Do not silently discard or override existing module-specific rules.



\## 5. Technology Constraints



\### Backend

\- NestJS

\- TypeScript

\- ESM modules

\- PostgreSQL

\- Prisma ORM

\- Redis and BullMQ

\- Socket.IO

\- Vitest



Backend conventions:

\- Preserve ESM import conventions, including `.js` extensions for relative imports.

\- Use `vi.fn()` and Vitest APIs in tests.

\- Follow existing module, service, controller, DTO, and provider patterns.

\- Keep authorization checks explicit and centralized where appropriate.

\- Validate external input.

\- Preserve transaction boundaries and idempotency guarantees.



\### Frontend

\- React

\- TypeScript

\- Vite

\- Tailwind CSS

\- Zustand

\- React Hook Form

\- Zod

\- Axios

\- Socket.IO Client



Frontend conventions:

\- Follow existing component and service organization.

\- Keep API communication consistent with existing service patterns.

\- Preserve authentication and refresh-token behavior.

\- Avoid unnecessary changes to the central App.tsx.

\- Maintain existing UI conventions and accessibility.



\### Database

\- PostgreSQL

\- Prisma ORM



Database rules:

\- Inspect the current schema before modifying data models.

\- Create appropriate Prisma migrations for schema changes.

\- Never modify historical migrations casually.

\- Preserve existing relationships, constraints, and data integrity.

\- Review migration impact before execution.

\- Never run destructive database operations without explicit approval.



\### OpenDoc

\- Rust edition 2024.

\- Toolchain pinned by the repository.

\- Cargo workspace with multiple crates.

\- WASM and JavaScript integration.



OpenDoc rules:

\- Read its nested AGENTS.md and relevant technical documentation.

\- Preserve document fidelity and unsupported document content where possible.

\- Avoid silent data loss.

\- Add regression tests for document parsing, layout, rendering, and export changes.

\- Follow OpenDoc-specific design, backlog, and verification workflows.

\- Do not assume that a successful basic Cargo test sweep covers every required quality gate.



\## 6. Critical Business Logic



Treat these areas as high-risk:



\### Authentication and Authorization

\- JWT access and refresh tokens.

\- Refresh-token hashing.

\- RBAC and permission enforcement.

\- Account lockout and throttling.

\- Centralized authorization policies.



Never weaken authorization to make a feature work.



\### Document Management

\- Document lifecycle.

\- Version management.

\- Document sharing and audience grants.

\- Department workspaces.

\- Document access policies.



Preserve document ownership, access control, and version integrity.



\### Approval and Signature Workflow

\- Management review.

\- Sequential signing.

\- Signature placement.

\- Signature profiles.

\- QR verification.

\- Signing Working Copy.

\- Final DOCX artifact.

\- Correction and rejection workflows.

\- Public verification.



Never change workflow state transitions without understanding their complete business impact.



The completed DOCX signature workflow has already been validated end-to-end. Do not repeat its entire validation or re-audit completed components unless a new issue or relevant change requires it.



\### Watermark and Document Security

\- Watermark templates and snapshots.

\- PDF security processing.

\- Document normalization.

\- DOCX-to-PDF conversion.

\- Flattened watermark and QR output.



Preserve fail-closed security behavior where required.



\### Background Processing

\- BullMQ.

\- Transactional outbox.

\- Idempotency.

\- Worker lifecycle.

\- Redis integration.



Preserve retry safety and prevent duplicate processing.



\## 7. Security Rules



Always consider:

\- Authentication and authorization boundaries.

\- Input validation.

\- File upload validation.

\- Path traversal.

\- Sensitive information exposure.

\- SQL and injection risks.

\- Token and session security.

\- Rate limiting.

\- Audit trail integrity.

\- Public verification security.



Never:

\- Print secrets or API keys.

\- Commit `.env` files or credentials.

\- Bypass permission checks.

\- Disable security validation merely to pass tests.

\- Expose private document storage through public endpoints.



\## 8. Development Workflow



For every non-trivial task:



\### Step 1 — Explore

\- Understand the requirement.

\- Locate relevant modules.

\- Read existing implementation and documentation.

\- Identify dependencies and affected components.



\### Step 2 — Analyze

\- Identify the root cause or implementation gap.

\- Check business logic and architectural implications.

\- Identify regression risks.



\### Step 3 — Plan

\- Describe proposed changes.

\- List affected files and modules.

\- Define tests and verification steps.

\- Identify any migration or compatibility impact.



For substantial or high-risk changes, present the plan and wait for approval before implementation.



\### Step 4 — Implement

\- Make focused changes.

\- Follow existing conventions.

\- Avoid unrelated refactoring.

\- Preserve existing functionality.



\### Step 5 — Verify

\- Run relevant tests.

\- Run relevant lint and type checks.

\- Build affected applications when appropriate.

\- Inspect the final diff.



\### Step 6 — Report

Summarize:

\- Root cause or requirement addressed.

\- Files changed.

\- Implementation details.

\- Tests and commands executed.

\- Actual test results.

\- Remaining risks or limitations.



\## 9. Git and Workspace Safety



The working tree may contain important uncommitted work.



Before modifying files:

\- Run `git status --short`.

\- Inspect existing changes in affected files.

\- Distinguish pre-existing changes from changes introduced by the current task.



Never execute without explicit approval:

\- `git reset --hard`

\- `git clean -fd`

\- `git checkout -- .`

\- Destructive rebases.

\- Forced pushes.

\- Bulk deletion of project files.

\- Destructive database commands.



Never overwrite or discard user changes.



Do not automatically stage, commit, or push changes unless explicitly requested.



\## 10. Dependency Management



Before adding a dependency:

\- Check whether existing dependencies already provide the capability.

\- Evaluate maintenance, compatibility, security, and bundle/runtime impact.

\- Prefer existing project conventions.

\- Explain the reason for introducing the dependency.



Use pnpm as the monorepo package manager.



Do not introduce npm lockfile changes unnecessarily.



\## 11. Testing Standards



Backend:

\- Vitest unit tests.

\- Integration tests where applicable.

\- E2E tests when available and relevant.

\- Prisma-related validation for database changes.



Frontend:

\- Run available lint and build checks.

\- Add appropriate tests when introducing or changing test infrastructure.



OpenDoc:

\- Follow crate-specific Rust test requirements.

\- Run relevant Cargo tests.

\- Run formatting and lint checks where appropriate.

\- Follow additional OpenDoc CI and regression requirements.



Do not report that an entire application is fully tested when only a limited test suite was executed.



\## 12. Documentation



Update documentation when changing:

\- Architecture.

\- Business workflows.

\- API contracts.

\- Database structures.

\- Security behavior.

\- Operational procedures.

\- Developer workflows.



Avoid creating duplicate documentation when an existing document should be updated.



\## 13. Communication



Communicate concisely and technically.



When uncertain:

\- State the uncertainty.

\- Inspect the relevant source.

\- Ask before making high-impact assumptions.



Do not invent existing functionality, test results, APIs, or architectural decisions.



Prefer correctness over speed and preserve the stability of the existing EDW system.
