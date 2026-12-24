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
  const show = (props: { error?: string; note?: string }) => {
    render(
      <FormField id="f" label="Campo" {...props}>
        {({ id }) => <input id={id} />}
      </FormField>,
    );
    return screen.getByText('Un messaggio molto lungo');
  };

  it('a long error wraps: one line reserved, never cut', () => {
    const message = show({ error: 'Un messaggio molto lungo' });
    expect(message).toHaveClass('min-h-5');
    expect(message).not.toHaveClass('truncate');
  });

  it('a note stays on one line: it comes and goes while typing', () => {
    expect(show({ note: 'Un messaggio molto lungo' })).toHaveClass('truncate', 'h-5');
  });
});
