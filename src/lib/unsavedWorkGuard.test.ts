import { expect, it } from 'vitest';
import { hasUnsavedWork, listUnsavedWorkLabels, registerUnsavedWork } from './unsavedWorkGuard';

it('keeps a second editor protected when another registration of the same draft ID is released', () => {
  const first = registerUnsavedWork('shared-id', 'first editor');
  const second = registerUnsavedWork('shared-id', 'second editor');
  try {
    first(); first();
    expect(hasUnsavedWork()).toBe(true);
    expect(listUnsavedWorkLabels()).toContain('second editor');
  } finally { first(); second(); }
  expect(hasUnsavedWork()).toBe(false);
});
