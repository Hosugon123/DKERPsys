const BUSINESS_ERRORS = new Set(['carry_allocation_conflict', 'procurement_submission_conflict']);

export async function readSyncWriteBusinessMessage(response: Response): Promise<string> {
  if (response.status !== 422) return '';
  try {
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object') return '';
    const error = body as { error?: unknown; message?: unknown };
    return typeof error.error === 'string' && BUSINESS_ERRORS.has(error.error) && typeof error.message === 'string'
      ? error.message.slice(0, 500) : '';
  } catch { return ''; }
}
