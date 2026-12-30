import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import EstimateForm from './EstimateForm.svelte';
import type { CatalogService, EstimateInput } from '../../lib/api';

const catalog: CatalogService[] = [
  {
    id: 'cat-1',
    name: 'GST Filing',
    defaultAmountPaise: 150000,
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z'
  }
];

describe('EstimateForm (v0.6.0)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders manual Client name and optional Mobile number with no client dropdown', async () => {
    const onSave = vi.fn<(input: EstimateInput) => Promise<void>>().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(EstimateForm, {
      catalogServices: catalog,
      submitting: false,
      serverError: '',
      onSave,
      onCancel
    });

    const nameInput = screen.getByLabelText('Client name *') as HTMLInputElement;
    const phoneInput = screen.getByLabelText('Mobile number (optional)') as HTMLInputElement;
    expect(nameInput.tagName).toBe('INPUT');
    expect(phoneInput.tagName).toBe('INPUT');
    expect(screen.queryByRole('combobox', { name: /client/i })).toBeNull();

    // Missing client name shows validation error
    await fireEvent.click(screen.getByRole('button', { name: 'Create estimate' }));
    expect(screen.getByText('Client name is required.')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    expect(screen.getByText('Default +91 if no country code.')).toBeTruthy();

    await fireEvent.input(nameInput, { target: { value: '  Rohan Mehta  ' } });
    await fireEvent.input(phoneInput, { target: { value: '09820012345' } });
    await fireEvent.blur(phoneInput);
    expect(phoneInput.value).toBe('+91 9820012345');
    await fireEvent.input(screen.getByLabelText('Package title *'), { target: { value: 'Annual GST Quote' } });
    await fireEvent.input(screen.getByLabelText('Service 1 cost in INR'), { target: { value: '12000' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create estimate' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        clientName: 'Rohan Mehta',
        clientPhone: '+91 9820012345',
        title: 'Annual GST Quote',
        billingTerm: '1_year',
        items: [
          {
            catalogServiceId: 'cat-1',
            serviceName: 'GST Filing',
            amountPaise: 1200000
          }
        ]
      })
    );
  });

  it('hides custom service input and disables saving when no services exist', () => {
    render(EstimateForm, {
      catalogServices: [],
      submitting: false,
      serverError: '',
      onSave: vi.fn(),
      onCancel: vi.fn()
    });

    expect(screen.queryByPlaceholderText('Custom service name')).toBeNull();
    expect(screen.getByText('No services available. Add services in Settings to build an estimate.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Create estimate' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '+ Add service' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
