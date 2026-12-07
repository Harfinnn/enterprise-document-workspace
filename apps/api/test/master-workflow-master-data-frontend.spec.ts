import { apiFetch } from '../../web/src/services/api.js';
import { getWorkflowMasterData } from '../../web/src/components/dashboard/approvals/master-workflow.service.js';

vi.mock('../../web/src/services/api.js', () => ({
  apiFetch: vi.fn(),
}));

describe('Master Workflow master-data frontend integration', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockImplementation(async (input) => {
      const path = String(input);
      const body = path.endsWith('/access-control/workflow-role-options')
        ? { success: true, data: [{ id: 'role-1', code: 'DOCUMENT_CONTROL', name: 'Document Control' }] }
        : path.endsWith('/departments/workflow-options')
          ? { data: [{ id: 'department-1', code: 'FIN', name: 'Finance' }] }
          : path.endsWith('/document-types/workflow-options')
            ? { data: [{ id: 'type-1', code: 'POLICY', name: 'Policy' }] }
            : { message: `Unexpected master-data request: ${path}` };
      const ok = !('message' in body);
      return new Response(JSON.stringify(body), {
        status: ok ? 200 : 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  });

  it('loads only workflow role, department, and document-type options', async () => {
    await expect(getWorkflowMasterData()).resolves.toEqual({
      roles: [{ id: 'role-1', code: 'DOCUMENT_CONTROL', name: 'Document Control' }],
      departments: [{ id: 'department-1', code: 'FIN', name: 'Finance' }],
      documentTypes: [{ id: 'type-1', code: 'POLICY', name: 'Policy' }],
    });

    const paths = vi.mocked(apiFetch).mock.calls.map(([input]) => String(input));
    expect(paths.some((path) => path.endsWith('/access-control/workflow-role-options'))).toBe(true);
    expect(paths.some((path) => path.endsWith('/departments/workflow-options'))).toBe(true);
    expect(paths.some((path) => path.endsWith('/document-types/workflow-options'))).toBe(true);
    expect(paths.some((path) => path.endsWith('/access-control/roles'))).toBe(false);
    expect(paths.some((path) => path.endsWith('/document-types?page=1&limit=100&status=ACTIVE'))).toBe(false);
  });
});
