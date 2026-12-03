/** Compatibility entry: editors now validate source revisions on restoration.
 * Never delete recovery drafts merely because unrelated cloud data was imported.
 */
export function ensureRemoteImportDraftPolicy(): void {
  // Retained for callers from older shells; no global draft-deletion listener.
}
