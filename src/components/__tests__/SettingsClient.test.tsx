// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SettingsClient from '@/app/settings/settings-client';
import { fetchJson } from '@/lib/fetch-json';

vi.mock('@/lib/fetch-json', () => ({ fetchJson: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('preserves option identity across loading and saving renders', async () => {
  vi.mocked(fetchJson).mockResolvedValue({ ok: true, value: 'prompt' });
  render(<SettingsClient />);
  const off = screen.getByRole('button', { name: /Off Never/ });
  await waitFor(() => expect(off.hasAttribute('disabled')).toBe(false));
  expect(screen.getByRole('button', { name: /Off Never/ })).toBe(off);
  fireEvent.click(off);
  await screen.findByText('Saved.');
  expect(screen.getByRole('button', { name: /Off Selected/ })).toBe(off);
});
