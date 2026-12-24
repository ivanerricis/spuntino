import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '@/i18n';
import { FormField } from '@/components/form-field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from './dialog';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './sheet';

beforeAll(() => {
  initI18n('it');
});

describe('close buttons', () => {
  it('a dialog: translated, 44 px, with room kept beside the title', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Titolo</DialogTitle>
          <DialogDescription>Testo</DialogDescription>
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>,
    );
    const [footer, corner] = screen.getAllByRole('button', { name: 'Chiudi' });
    expect(footer).toBeInTheDocument();
    expect(corner).toHaveClass('size-11');
    expect(screen.getByRole('dialog')).toHaveAttribute('data-close-button');
    expect(screen.queryByText('Close')).not.toBeInTheDocument();
  });

  it('a sheet too', () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Titolo</SheetTitle>
          <SheetDescription>Testo</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.getByRole('button', { name: 'Chiudi' })).toHaveClass('size-11');
  });
});

describe('FormField messages', () => {
  it.each([
    ['error', { error: 'Un messaggio molto lungo' }],
    ['note', { note: 'Un messaggio molto lungo' }],
  ])('a long %s wraps: one line reserved, never cut', (_, props) => {
    render(
      <FormField id="f" label="Campo" {...props}>
        {({ id }) => <input id={id} />}
      </FormField>,
    );
    const message = screen.getByText('Un messaggio molto lungo');
    expect(message).toHaveClass('min-h-5');
    expect(message).not.toHaveClass('truncate', 'h-5');
  });
});
