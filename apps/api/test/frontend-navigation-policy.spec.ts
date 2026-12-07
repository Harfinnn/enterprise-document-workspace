// Render real web components with the existing Vitest runner; apps/web has no
// separate test script or DOM test dependencies yet.
import { createElement } from '../../web/node_modules/react/index.js';
import { renderToStaticMarkup } from '../../web/node_modules/react-dom/server.js';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import DashboardSidebar from '../../web/src/components/dashboard/DashboardSidebar.js';
import DashboardOverview from '../../web/src/components/dashboard/DashboardOverview.js';
import {
  getVersionManagementCapabilities,
  VersionManagementGate,
} from '../../web/src/components/dashboard/dashboard.authorization.js';
import DepartmentManagement from '../../web/src/components/dashboard/department-management/DepartmentManagement.js';
import UserManagement from '../../web/src/components/dashboard/user-management/UserManagement.js';
import UserDetail from '../../web/src/components/dashboard/user-management/UserDetail.js';
import ApprovalInbox from '../../web/src/components/dashboard/approvals/ApprovalInbox.js';
import type { DashboardUser } from '../../web/src/components/dashboard/dashboard.types.js';
import type { ManagedUser } from '../../web/src/components/dashboard/user-management/user-management.types.js';

function testUser(roles: string[], permissions: string[] = []): DashboardUser {
  return {
    id: 'user-1',
    fullName: 'Test User',
    email: 'test@example.invalid',
    roles: roles.map((code) => ({ code, name: code })),
    permissions,
  };
}

function renderSidebar(roles: string[], permissions: string[] = []) {
  return renderToStaticMarkup(
    createElement(DashboardSidebar, {
      user: testUser(roles, permissions),
      activeMenu: 'documents',
      sidebarOpen: false,
      sidebarCollapsed: false,
      onMenuChange: vi.fn(),
      onClose: vi.fn(),
      onToggleCollapse: vi.fn(),
    }),
  );
}

describe('frontend authorization navigation policy', () => {
  it('shows Management history in Keputusan Terbaru without a separate tab', () => {
    vi.stubGlobal('window', { location: { search: '' } });
    const management = renderToStaticMarkup(
      createElement(ApprovalInbox, {
        roles: ['MANAGEMENT'],
        permissions: ['workflow.history.read'],
      }),
    );
    const managementWithoutPermission = renderToStaticMarkup(
      createElement(ApprovalInbox, { roles: ['MANAGEMENT'], permissions: [] }),
    );
    const documentControl = renderToStaticMarkup(
      createElement(ApprovalInbox, {
        roles: ['DOCUMENT_CONTROL'],
        permissions: ['workflow.history.read'],
      }),
    );

    expect(management).toContain('Keputusan Terbaru');
    expect(management).toContain('Memuat keputusan terbaru');
    expect(management).not.toContain('Riwayat Persetujuan');
    expect(managementWithoutPermission).not.toContain('Keputusan Terbaru');
    expect(documentControl).not.toContain('Keputusan Terbaru');
    expect(documentControl).toContain('Approval Inbox');
    vi.unstubAllGlobals();
  });

  it('loads Management history on mount only for authorized roles and keeps panel controls', async () => {
    const source = await readFile(
      resolve(
        process.cwd(),
        '../web/src/components/dashboard/approvals/ApprovalInbox.tsx',
      ),
      'utf8',
    );
    expect(source).toContain('if (!canSeeManagementHistory) return;');
    expect(source).toContain('/approvals/management-history?');
    expect(source).toContain('/approvals/management-history/${actionLogId}');
    expect(source).toContain('managementHistoryGroups.map((entries)');
    expect(source).toContain('groups.get(entry.document.id)');
    expect(source).toContain('recentDecisions.length > 0');
    expect(source).toContain('recentDecisions.map((entry)');
    expect(source).toContain('Filter tindakan keputusan terbaru');
    expect(source).toContain('Filter status keputusan terbaru');
    expect(source).toContain('setHistoryPage((value) => value + 1)');
    expect(source).toContain('Coba lagi');
    expect(source).toContain('ManagementHistoryTimeline');
    expect(source).not.toContain('activeTab');
  });

  it('keeps single-role navigation and permission checks aligned', () => {
    const markup = renderSidebar(
      ['IT_SUPERADMIN'],
      ['audit.read', 'department.read', 'document.version.read'],
    );

    expect(markup).toContain('Overview');
    expect(markup).toContain('Audit Log');
    expect(markup).toContain('Departments');
    expect(markup).toContain('Document Comparison');
    expect(renderSidebar(['USER'], [])).not.toContain('Overview');
    expect(renderSidebar(['IT_SUPERADMIN'], [])).not.toContain('Audit Log');
    expect(
      renderSidebar(['IT_SUPERADMIN'], ['approval.workflow.manage']),
    ).not.toContain('Departments');
  });

  it('shows navigation granted by secondary roles while still requiring permissions', () => {
    const markup = renderSidebar(
      ['IT_SUPERADMIN', 'MANAGEMENT', 'DEPARTMENT_HEAD'],
      ['organizational-insights.read', 'document.version.read'],
    );

    expect(markup).toContain('Document Monitoring');
    expect(markup).toContain('Document Comparison');
    expect(renderSidebar(['IT_SUPERADMIN', 'MANAGEMENT'], [])).not.toContain(
      'Document Monitoring',
    );
    expect(
      renderSidebar(['IT_SUPERADMIN', 'DEPARTMENT_HEAD'], []),
    ).not.toContain('Document Comparison');
    expect(markup.match(/Document Comparison/g)).toHaveLength(1);
  });

  it('allows MANAGEMENT into read-only Version Management but not Compare Version', () => {
    expect(
      getVersionManagementCapabilities(
        testUser(['MANAGEMENT'], ['document.version.read', 'document.share']),
      ),
    ).toMatchObject({
      canAccess: true,
      canCompare: false,
      canViewDetails: false,
    });
    expect(
      getVersionManagementCapabilities(
        testUser(['MANAGEMENT'], ['document.share']),
      ).canAccess,
    ).toBe(false);
  });

  it('shows Department Control and Management features to authorized secondary roles', () => {
    const auditAndWorkflowMarkup = renderSidebar(
      ['USER', 'DOCUMENT_CONTROL'],
      ['audit.read', 'approval.workflow.manage'],
    );

    expect(auditAndWorkflowMarkup).toContain('Audit Log');
    expect(auditAndWorkflowMarkup).not.toContain('Departments');
    expect(auditAndWorkflowMarkup).toContain('Master Workflow');
    expect(
      renderSidebar(['USER', 'DOCUMENT_CONTROL'], ['audit.read']),
    ).not.toContain('Departments');

    const monitoringMarkup = renderToStaticMarkup(
      createElement(DashboardOverview, {
        user: testUser(
          ['IT_SUPERADMIN', 'MANAGEMENT'],
          ['organizational-insights.read'],
        ),
        onNavigate: vi.fn(),
      }),
    );
    expect(monitoringMarkup).toContain('Document Monitoring');
  });

  it('shows Master Workflow but hides Role and Document Type administration from DOCUMENT_CONTROL', () => {
    const markup = renderSidebar(
      ['DOCUMENT_CONTROL'],
      ['approval.workflow.manage', 'role.read', 'document-type.read'],
    );

    expect(markup).toContain('Master Workflow');
    expect(markup).not.toContain('Role Management');
    expect(markup).not.toContain('Document Types');
    expect(renderSidebar(['DOCUMENT_CONTROL'], [])).not.toContain(
      'Master Workflow',
    );
    expect(renderSidebar(['IT_SUPERADMIN'], ['document-type.read'])).toContain(
      'Document Types',
    );
    expect(renderSidebar(['IT_SUPERADMIN'], [])).not.toContain(
      'Document Types',
    );
  });

  it('shows Department Management actions only for IT users with matching permissions', () => {
    const documentControlMarkup = renderToStaticMarkup(
      createElement(DepartmentManagement, {
        roles: ['DOCUMENT_CONTROL'],
        permissions: [
          'approval.workflow.manage',
          'department.create',
          'department.update',
        ],
      }),
    );
    expect(documentControlMarkup).not.toContain('Tambah Departemen');

    const readOnlyItMarkup = renderToStaticMarkup(
      createElement(DepartmentManagement, {
        roles: ['IT_SUPERADMIN'],
        permissions: ['department.read'],
      }),
    );
    expect(readOnlyItMarkup).not.toContain('Tambah Departemen');

    const createAuthorizedMarkup = renderToStaticMarkup(
      createElement(DepartmentManagement, {
        roles: ['IT_SUPERADMIN'],
        permissions: ['department.read', 'department.create'],
      }),
    );
    expect(createAuthorizedMarkup).toContain('Tambah Departemen');
  });

  it('gates User Management menu and Add User action by their permissions', () => {
    expect(renderSidebar(['IT_SUPERADMIN'], ['user.read'])).toContain(
      'User Management',
    );
    expect(renderSidebar(['IT_SUPERADMIN'], [])).not.toContain(
      'User Management',
    );

    const withoutCreate = renderToStaticMarkup(
      createElement(UserManagement, { permissions: ['user.read'] }),
    );
    expect(withoutCreate).not.toContain('Add User');
    expect(withoutCreate).toContain('All Users');

    const withoutRead = renderToStaticMarkup(
      createElement(UserManagement, { permissions: ['user.create'] }),
    );
    expect(withoutRead).not.toContain('Add User');
    expect(withoutRead).not.toContain('View Detail');
    expect(withoutRead).toContain(
      'Anda tidak memiliki izin untuk melihat pengguna.',
    );

    const withCreate = renderToStaticMarkup(
      createElement(UserManagement, {
        permissions: ['user.read', 'user.create'],
      }),
    );
    expect(withCreate).toContain('Add User');
  });

  it('gates user detail edit, status, and activation actions by endpoint permissions', () => {
    const user: ManagedUser = {
      id: 'managed-user',
      employeeNo: 'E-1',
      fullName: 'Managed User',
      email: 'managed@example.invalid',
      phoneNumber: null,
      phoneNumberVerifiedAt: null,
      isActive: true,
      emailVerifiedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      department: null,
      userRoles: [{ role: { id: 'user-role', code: 'USER', name: 'USER' } }],
    };
    const props = {
      user,
      onClose: vi.fn(),
      onEdit: vi.fn(),
      onActivate: vi.fn(async () => undefined),
      onDeactivate: vi.fn(async () => undefined),
      onResendActivation: vi.fn(async () => undefined),
    };
    const denied = renderToStaticMarkup(
      createElement(UserDetail, { ...props, permissions: [] }),
    );
    const permitted = renderToStaticMarkup(
      createElement(UserDetail, {
        ...props,
        permissions: ['user.update', 'user.status.manage'],
      }),
    );

    expect(denied).not.toContain('Edit User');
    expect(denied).not.toContain('Deactivate Account');
    expect(permitted).toContain('Edit User');
    expect(permitted).toContain('Deactivate Account');
    expect(permitted).not.toContain('Resend Activation Email');
  });

  it.each(['IT_SUPERADMIN', 'DOCUMENT_CONTROL', 'DEPARTMENT_HEAD'])(
    'renders Version Management for %s only with document.version.read',
    (role) => {
      expect(renderSidebar([role], ['document.version.read'])).toContain(
        'Document Comparison',
      );
      const authorized = renderToStaticMarkup(
        createElement(
          VersionManagementGate,
          { user: testUser([role], ['document.version.read']) },
          createElement('button', null, 'Version Management'),
        ),
      );
      const missingPermission = renderToStaticMarkup(
        createElement(
          VersionManagementGate,
          { user: testUser([role], []) },
          createElement('button', null, 'Version Management'),
        ),
      );

      expect(authorized).toContain('Version Management');
      expect(missingPermission).not.toContain('Version Management');
    },
  );

  it('grants USER read-only Version Management and preserves capabilities from an authorized secondary role', () => {
    const userOnly = testUser(
      ['USER'],
      ['document.version.read', 'document.read', 'document.download'],
    );
    const userCapabilities = getVersionManagementCapabilities(userOnly);
    expect(userCapabilities).toEqual({
      canAccess: true,
      canCompare: false,
      canViewDetails: false,
      isReadOnlyUser: true,
    });
    expect(
      renderToStaticMarkup(
        createElement(
          VersionManagementGate,
          { user: userOnly },
          createElement('button', null, 'Version Management'),
        ),
      ),
    ).toContain('Version Management');
    expect(
      getVersionManagementCapabilities(
        testUser(['USER', 'DEPARTMENT_HEAD'], ['document.version.read']),
      ),
    ).toEqual({
      canAccess: true,
      canCompare: true,
      canViewDetails: true,
      isReadOnlyUser: false,
    });
    expect(
      getVersionManagementCapabilities(testUser(['USER'], [])),
    ).toMatchObject({ canAccess: false });
  });

  it('does not grant Version Management to an unlisted role', () => {
    const markup = renderToStaticMarkup(
      createElement(
        VersionManagementGate,
        { user: testUser(['AUDITOR'], ['document.version.read']) },
        createElement('button', null, 'Version Management'),
      ),
    );
    expect(markup).not.toContain('Version Management');
  });
});
