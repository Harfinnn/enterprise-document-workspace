import { createElement } from '../../web/node_modules/react/index.js';
import type { ReactElement } from '../../web/node_modules/react/index.js';
import { renderToStaticMarkup } from '../../web/node_modules/react-dom/server.js';
import VersionShareButton, {
  canManageDirectShares,
  canRevokeAudienceGrant,
  canShareVersion,
  canShareUsers,
} from '../../web/src/components/dashboard/version-management/VersionShareButton.js';
import DocumentVersionSharingDialog from '../../web/src/components/dashboard/version-management/DocumentVersionSharingDialog.js';
import type { DashboardUser } from '../../web/src/components/dashboard/dashboard.types.js';
import type {
  ManagedVersion,
  VersionManagementDocument,
} from '../../web/src/components/dashboard/version-management/version-management.types.js';

const version: ManagedVersion = {
  id: 'version-2',
  majorVersion: 2,
  minorVersion: 0,
  isOriginal: false,
  isObsolete: false,
  sharedToAllAt: null,
  obsoleteAt: null,
  obsoleteReason: null,
  originalFileName: 'revision.docx',
  mimeType:
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  fileSize: '10',
  documentDate: null,
  expiredAt: null,
  changeNotes: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  uploadedBy: null,
};

const departmentDocument: VersionManagementDocument = {
  id: 'document-1',
  ownerId: 'owner-1',
  workspaceType: 'DEPARTMENT',
  departmentId: 'department-1',
  documentNumber: 'EDW-1',
  title: 'Test',
  description: null,
  status: 'PUBLISHED',
  updatedAt: '2026-12-01T00:00:00.000Z',
  currentMajorVersion: 2,
  currentMinorVersion: 0,
  documentType: { id: 'type-1', name: 'Type', code: 'TYPE' },
  department: { id: 'department-1', name: 'Department', code: 'D1' },
  versions: [version],
};

function testUser(
  role: string,
  permissions = ['document.share'],
): DashboardUser {
  return {
    id: 'user-1',
    fullName: 'Test User',
    email: 'test@example.invalid',
    departmentId: 'department-1',
    roles: [{ code: role, name: role }],
    permissions,
  };
}

describe('Version Management sharing action', () => {
  it.each([
    'IT_SUPERADMIN',
    'DOCUMENT_CONTROL',
    'MANAGEMENT',
    'DEPARTMENT_HEAD',
  ])('renders icon-only share action for authorized %s', (role) => {
    const markup = renderToStaticMarkup(
      createElement(VersionShareButton, {
        user: testUser(role),
        document: departmentDocument,
        version,
        onOpen: vi.fn(),
      }),
    );
    expect(markup).toContain('aria-label="Bagikan versi: revision.docx"');
    expect(markup).toContain('title="Bagikan versi"');
  });

  it('hides sharing when permission, department scope, ownership, or version status fails', () => {
    expect(
      canShareVersion(
        testUser('DEPARTMENT_HEAD', []),
        departmentDocument,
        version,
      ),
    ).toBe(false);
    expect(
      canShareVersion(
        testUser('DEPARTMENT_HEAD'),
        { ...departmentDocument, departmentId: 'department-2' },
        version,
      ),
    ).toBe(false);
    expect(canShareVersion(testUser('USER'), departmentDocument, version)).toBe(
      false,
    );
    expect(
      canShareVersion(
        testUser('USER'),
        {
          ...departmentDocument,
          workspaceType: 'PERSONAL',
          ownerId: 'someone-else',
        },
        version,
      ),
    ).toBe(false);
    expect(
      canShareVersion(testUser('DOCUMENT_CONTROL'), departmentDocument, {
        ...version,
        isObsolete: true,
      }),
    ).toBe(false);
  });

  it('opens the sharing action with the selected version identity', () => {
    const onOpen = vi.fn();
    const element = VersionShareButton({
      user: testUser('MANAGEMENT'),
      document: departmentDocument,
      version,
      onOpen,
    }) as ReactElement<{ onClick: () => void }>;
    element.props.onClick();
    expect(onOpen).toHaveBeenCalledWith(version);
    expect(onOpen.mock.calls[0][0].id).toBe('version-2');
  });

  it('keeps a permission holder able to open the grant list after losing the issuing role', () => {
    const formerDepartmentHead: DashboardUser = {
      ...testUser('USER'),
      roles: [{ code: 'USER', name: 'User' }],
    };
    expect(canManageDirectShares(formerDepartmentHead, departmentDocument)).toBe(
      false,
    );
    expect(
      canShareUsers(formerDepartmentHead, departmentDocument, version),
    ).toBe(false);
    expect(
      canRevokeAudienceGrant([], formerDepartmentHead.id, {
        sharedByUserId: formerDepartmentHead.id,
      }),
    ).toBe(true);
    expect(
      canRevokeAudienceGrant([], formerDepartmentHead.id, {
        sharedByUserId: 'another-user',
      }),
    ).toBe(false);
    expect(
      canRevokeAudienceGrant(['DOCUMENT_CONTROL'], formerDepartmentHead.id, {
        sharedByUserId: 'another-user',
      }),
    ).toBe(true);

    const markup = renderToStaticMarkup(
      createElement(VersionShareButton, {
        user: formerDepartmentHead,
        document: departmentDocument,
        version,
        onOpen: vi.fn(),
      }),
    );
    expect(markup).toContain('Kelola sharing versi');
  });

  it.each(['MANAGEMENT', 'DEPARTMENT_HEAD'])(
    'renders Share to All option for %s',
    (role) => {
      const markup = renderToStaticMarkup(
        createElement(DocumentVersionSharingDialog, {
          documentId: departmentDocument.id,
          versionId: version.id,
          versionLabel: version.originalFileName,
          sharedToAllAt: null,
          canShareAll: true,
          canShareUsers: true,
          canManageDirectShares: true,
          userId: 'user-1',
          roleCodes: [role],
          onClose: vi.fn(),
          onChanged: vi.fn().mockResolvedValue(undefined),
        }),
      );
      expect(markup).toContain('Share to All');
      expect(markup).toContain('Share to Users');
    },
  );

  it('does not render Share to All for USER', () => {
    const markup = renderToStaticMarkup(
      createElement(DocumentVersionSharingDialog, {
        documentId: departmentDocument.id,
        versionId: version.id,
        versionLabel: version.originalFileName,
        sharedToAllAt: null,
        canShareAll: false,
        canShareUsers: true,
        canManageDirectShares: true,
        userId: 'user-1',
        roleCodes: ['USER'],
        onClose: vi.fn(),
        onChanged: vi.fn().mockResolvedValue(undefined),
      }),
    );
    expect(markup).not.toContain('Share to All');
    expect(markup).toContain('Share to Users');
  });
});
