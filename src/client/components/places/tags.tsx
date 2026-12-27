import { Plus, Tag } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cleanTag, sameTag, TAG_MAX, TAGS_MAX } from '@shared/places';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTags } from '@/lib/places';
import { cn } from '@/lib/utils';

const big = 'inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium';
const focus = 'outline-none focus-visible:ring-3 focus-visible:ring-ring/60';

/** The tags of a place in a list: one line, and those that do not fit are left out whole. */
export function TagLine({ tags }: { tags: readonly string[] }) {
  const { t } = useTranslation();
  if (!tags.length) return null;
  return (
    <ul aria-label={t('places.tags.label')} className="mt-1.5 flex h-5.5 flex-wrap gap-1 overflow-hidden">
      {tags.map((tag) => (
        <li key={tag} className="flex h-5.5 max-w-full items-center gap-1 rounded-full border px-2 text-xs font-medium">
          <Tag aria-hidden weight="duotone" className="size-3 shrink-0" />
          <span className="truncate">{tag}</span>
        </li>
      ))}
    </ul>
  );
}

/** The tags in the page of a place: each one opens the places that have it. */
export function TagLinks({ tags }: { tags: readonly string[] }) {
  const { t } = useTranslation();
  if (!tags.length) return null;
  return (
    <ul aria-label={t('places.tags.label')} className="flex flex-wrap gap-2 pt-1">
      {tags.map((tag) => (
        <li key={tag} className="max-w-full">
          <Link
            to={`/?${new URLSearchParams({ etichette: tag }).toString()}`}
            className={cn(big, focus, 'bg-card hover:bg-accent/60')}
          >
            <Tag aria-hidden weight="duotone" className="size-4 shrink-0" />
            <span className="truncate">{tag}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Tags to switch on and off, for the form and for the filters. */
export function TagToggles({
  tags,
  value,
  onChange,
  labelledBy,
  disabled = false,
  children,
}: {
  tags: readonly string[];
  value: readonly string[];
  onChange: (tags: string[]) => void;
  labelledBy: string;
  /** No more can be added: the ones chosen can still be taken off. */
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-2">
      {tags.map((tag) => {
        const on = value.some((x) => sameTag(x, tag));
        return (
          <button
            key={tag}
            type="button"
            aria-pressed={on}
            disabled={disabled && !on}
            onClick={() => onChange(on ? value.filter((x) => !sameTag(x, tag)) : [...value, tag])}
            className={cn(
              big,
              focus,
              'transition-colors disabled:opacity-50',
              on ? 'border-foreground bg-foreground text-background' : 'bg-card hover:bg-accent/60',
            )}
          >
            <Tag aria-hidden weight={on ? 'fill' : 'duotone'} className="size-4 shrink-0" />
            <span className="truncate">{tag}</span>
          </button>
        );
      })}
      {children}
    </div>
  );
}

/** The tags of a place in its form: the user's own ones to tap, and a field for a new one. */
export function TagsField({ value, onChange }: { value: string[]; onChange: (tags: string[]) => void }) {
  const { t } = useTranslation();
  const uid = useId();
  const { tags: own, loaded } = useTags();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  // Made here, then switched off: they stay in sight until the form closes.
  const [made, setMade] = useState<string[]>([]);
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  // Who has none yet starts from a few ideas; they become tags only if chosen.
  const ideas = loaded && !own.length ? t('places.tags.ideas').split('|') : [];
  const shown = [...own, ...ideas, ...value, ...made].filter((x, i, all) => all.findIndex((y) => sameTag(x, y)) === i);
  const full = value.length >= TAGS_MAX;

  const add = () => {
    const tag = cleanTag(text);
    setText('');
    if (!tag || full) return;
    // Written again with other capitals, it is still the same tag.
    const known = shown.find((x) => sameTag(x, tag)) ?? tag;
    if (!shown.includes(known)) setMade((m) => [...m, known]);
    if (!value.some((x) => sameTag(x, known))) onChange([...value, known]);
  };
  const close = () => {
    refocus.current = true;
    setAdding(false);
  };
  // The text field goes away with the focus in it: it returns to "Nuova", back only after this render, or to the
  // whole group when there is no room for more.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (!adding || full) (opener.current ?? field.current)?.focus();
  });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // it would save the place
      refocus.current = true;
      add();
    } else if (e.key === 'Escape') {
      setText('');
      close();
    }
  };

  return (
    <div ref={field} tabIndex={-1} className="space-y-2 pb-4 outline-none">
      <div>
        <p id={`${uid}-label`} className="text-base font-medium">
          {t('places.tags.label')}
        </p>
        <p className="text-sm text-muted-foreground">
          {full ? t('places.tags.full', { count: TAGS_MAX }) : t('places.tags.hint')}
        </p>
      </div>
      <TagToggles tags={shown} value={value} onChange={onChange} labelledBy={`${uid}-label`} disabled={full}>
        {adding || full ? null : (
          <button
            ref={opener}
            type="button"
            onClick={() => setAdding(true)}
            className={cn(big, focus, 'border-dashed text-primary hover:bg-accent/60')}
          >
            <Plus aria-hidden weight="bold" className="size-4" />
            {t('places.tags.new')}
          </button>
        )}
      </TagToggles>
      {adding && !full ? (
        <div className="flex gap-2">
          <Input
            autoFocus
            aria-label={t('places.tags.newLabel')}
            value={text}
            maxLength={TAG_MAX}
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => setText(e.target.value.replace(',', ''))}
            onKeyDown={onKeyDown}
            // Going on with the form without tapping "Aggiungi" must not lose what was written.
            onBlur={add}
            className="h-11 flex-1 text-base"
          />
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              add();
              close();
            }}
          >
            {t('places.tags.add')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
