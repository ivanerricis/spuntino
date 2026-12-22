import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n, { initI18n } from '@/i18n';
import { StarRating, StarRatingInput } from './star-rating';

beforeAll(() => {
  initI18n('it');
});
afterEach(async () => {
  await i18n.changeLanguage('it');
});

function Harness({ initial = null, onChange }: { initial?: number | null; onChange?: (v: number) => void }) {
  const [value, setValue] = useState<number | null>(initial);
  return (
    <>
      <span id="r-label">Voto</span>
      <StarRatingInput
        id="r"
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
      />
    </>
  );
}

/** A pointer event on the slider: jsdom has no PointerEvent, and no layout (the box is 200 px wide, from x=0). */
function point(type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, pointerType = 'touch') {
  const slider = screen.getByRole('slider');
  slider.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 40, right: 200, bottom: 40 }) as DOMRect;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 5, button: 0 });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: 1 } });
  fireEvent(slider, event);
}

describe('StarRating (display)', () => {
  it('shows half stars as text in the language of the app', async () => {
    const { rerender } = render(<StarRating value={3.5} />);
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', '3,5 stelle');
    expect(screen.getByRole('meter')).toHaveStyle({ '--control-value': '3.5' });
    await i18n.changeLanguage('en');
    rerender(<StarRating value={3.5} />);
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', '3.5 stars');
    rerender(<StarRating value={1} />);
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', '1 star');
  });
});

describe('StarRatingInput', () => {
  it('is a slider from 0.5 to 5 that says "no rating" until it has a value', () => {
    render(<Harness />);
    const slider = screen.getByRole('slider', { name: 'Voto' });
    expect(slider).toHaveAttribute('aria-valuemin', '0.5');
    expect(slider).toHaveAttribute('aria-valuemax', '5');
    expect(slider).toHaveAttribute('aria-valuetext', 'Nessun voto');
  });

  it('the left half of a star gives x.5, the right half the whole star', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    // 5 stars in 200 px: the third star spans 80-120 px.
    point('pointerdown', 90);
    expect(onChange).toHaveBeenLastCalledWith(2.5);
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '2.5');
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '2,5 stelle');
    point('pointerup', 90);
    point('pointerdown', 110);
    expect(onChange).toHaveBeenLastCalledWith(3);
    point('pointerup', 110);
    point('pointerdown', 2);
    expect(onChange).toHaveBeenLastCalledWith(0.5);
    point('pointerup', 2);
    point('pointerdown', 199);
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it('dragging along the stars changes the value until the finger is lifted', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    point('pointerdown', 30);
    point('pointermove', 150);
    expect(onChange).toHaveBeenLastCalledWith(4);
    point('pointerup', 150);
    point('pointermove', 20, 'touch');
    expect(onChange).toHaveBeenLastCalledWith(4);
  });

  it('works from the keyboard: arrows move by half a star, Home and End jump, nothing goes out of range', async () => {
    render(<Harness />);
    const slider = screen.getByRole('slider');
    slider.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(slider).toHaveAttribute('aria-valuenow', '0.5');
    await userEvent.keyboard('{ArrowRight}{ArrowUp}');
    expect(slider).toHaveAttribute('aria-valuenow', '1.5');
    await userEvent.keyboard('{ArrowLeft}');
    expect(slider).toHaveAttribute('aria-valuetext', '1 stella');
    await userEvent.keyboard('{PageUp}');
    expect(slider).toHaveAttribute('aria-valuenow', '2');
    await userEvent.keyboard('{End}');
    expect(slider).toHaveAttribute('aria-valuenow', '5');
    await userEvent.keyboard('{ArrowRight}');
    expect(slider).toHaveAttribute('aria-valuenow', '5');
    await userEvent.keyboard('{Home}{ArrowLeft}');
    expect(slider).toHaveAttribute('aria-valuenow', '0.5');
    expect(slider).toHaveAttribute('aria-valuetext', '0,5 stelle');
  });

  it('shows the number next to the stars, in the language of the app', async () => {
    await i18n.changeLanguage('en');
    render(<Harness initial={3.5} />);
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '3.5 stars');
    expect(screen.getByText('3.5 / 5')).toBeInTheDocument();
  });
});
