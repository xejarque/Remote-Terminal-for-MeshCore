/**
 * Tests for @-mention autocomplete in MessageInput.
 *
 * Verifies that typing "@" opens the contact popup, that results filter by
 * name, and that selecting a result inserts the meshcore-open reply-mention
 * token "@[Name] " at the caret.
 */

import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { MessageInput } from '../components/MessageInput';
import type { Contact } from '../types';

// Contact fixtures — minimal fields the autocomplete touches.
function makeContact(public_key: string, name: string | null): Contact {
  return {
    public_key,
    name,
    type: 1,
    flags: 0,
    direct_path: null,
    direct_path_len: 0,
    direct_path_hash_mode: 0,
    last_advert: null,
    lat: null,
    lon: null,
    last_seen: null,
    on_radio: true,
    favorite: false,
    last_contacted: null,
    last_read_at: null,
    first_seen: null,
  };
}

const contacts: Contact[] = [
  makeContact('a'.repeat(64), 'Alice'),
  makeContact('b'.repeat(64), 'Bob'),
  makeContact('c'.repeat(64), 'Carol'),
];

describe('MessageInput mention autocomplete', () => {
  const onSend = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function renderInput(contactsProps: Contact[] = contacts) {
    return render(
      <MessageInput
        onSend={onSend}
        disabled={false}
        conversationType="contact"
        placeholder="Type a message..."
        contacts={contactsProps}
      />
    );
  }

  function getInput() {
    return screen.getByPlaceholderText('Type a message...') as HTMLTextAreaElement;
  }

  function typeAtCaret(value: string, caretPos: number) {
    const input = getInput();
    fireEvent.change(input, { target: { value } });
    input.setSelectionRange(caretPos, caretPos);
    fireEvent.change(input, { target: { value } });
  }

  it('opens the popup when typing "@"', () => {
    renderInput();
    typeAtCaret('@', 1);
    // All matching contacts listed
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Bob')).toBeTruthy();
    expect(screen.getByText('Carol')).toBeTruthy();
  });

  it('filters results by name as the query grows', () => {
    renderInput();
    typeAtCaret('@Al', 3);
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.queryByText('Bob')).toBeNull();
    expect(screen.queryByText('Carol')).toBeNull();
  });

  it('is case-insensitive when filtering', () => {
    renderInput();
    typeAtCaret('@al', 3);
    expect(screen.getByText('Alice')).toBeTruthy();
  });

  it('inserts the @[Name] token on click and closes the popup', () => {
    renderInput();
    typeAtCaret('@Al', 3);
    fireEvent.click(screen.getByText('Alice'));
    expect(getInput().value).toBe('@[Alice] ');
    expect(screen.queryByText('Bob')).toBeNull();
  });

  it('selects the highlighted result with Enter', () => {
    renderInput();
    typeAtCaret('@', 1);
    fireEvent.keyDown(getInput(), { key: 'Enter' });
    expect(getInput().value).toBe('@[Alice] ');
  });

  it('closes the popup when the caret leaves the mention', () => {
    renderInput();
    typeAtCaret('hi @bo', 6);
    expect(screen.getByText('Bob')).toBeTruthy();
    getInput().setSelectionRange(1, 1);
    fireEvent.select(getInput());
    expect(screen.queryByText('Bob')).toBeNull();
    fireEvent.keyDown(getInput(), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('hi @bo');
  });

  it('does not open the popup for an @ inside a word', () => {
    renderInput();
    // "foo@bar" — the @ is not at a word boundary
    typeAtCaret('foo@bar', 7);
    expect(screen.queryByText('Alice')).toBeNull();
  });

  it('closes the popup when no contacts match', () => {
    renderInput();
    typeAtCaret('@Zz', 3);
    expect(screen.getByText(/No se encontraron contactos/)).toBeTruthy();
  });

  it('shows empty message when there are no contacts', () => {
    renderInput([]);
    typeAtCaret('@', 1);
    expect(screen.getByText(/Lista de contactos vac/)).toBeTruthy();
  });
});
