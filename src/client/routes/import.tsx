import { ArrowSquareOut, CheckCircle, FileArrowUp, MapPin, WarningCircle } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { PlaceImportInput, PlaceImportResponse } from '@shared/places';
import { FormField } from '@/components/form-field';
import { PageHeader } from '@/components/page-header';
import { CategoryOptions, CategorySelect } from '@/components/places/category-select';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useHoldReload } from '@/lib/unsaved';
import { errorText } from '@/lib/auth';
import { useCategoryTree } from '@/lib/categories';
import { readGoogleExport, type ImportedList, type ImportedPlace } from '@/lib/google-import';
import { guessCategoryByName } from '@/lib/osm-category';
import { invalidatePlaces, placesApi } from '@/lib/places';

type Created = PlaceImportResponse['items'][number];
type ImportItem = PlaceImportInput['items'][number];

/** Rows on screen at first, and added each time: a list can have hundreds. */
const PAGE = 50;
const CHECK_SIZE = 200;
/** Under the server's limits for one request: 100 places, 64 KB. */
const BATCH_ITEMS = 100;
const BATCH_BYTES = 48 * 1024;

/** The places saved on Google Maps, from a Google Takeout file: how to get it, what to take, what came in. */
export function ImportPage() {
  const { t } = useTranslation();
  const [lists, setLists] = useState<ImportedList[] | null>(null);
  const [created, setCreated] = useState<Created[] | null>(null);
  useHoldReload(lists !== null);

  if (!lists) {
    return (
      <Step title={t('places.import.title')}>
        <ChooseFile onRead={setLists} />
      </Step>
    );
  }
  if (created) {
    return (
      <Step key="done" title={t('places.import.title')} moved>
        <Done created={created} onOtherList={lists.length > 1 ? () => setCreated(null) : undefined} />
      </Step>
    );
  }
  return (
    <Step key="pick" title={t('places.import.pickTitle')} moved>
      <PickPlaces lists={lists} onOtherFile={() => setLists(null)} onDone={setCreated} />
    </Step>
  );
}

/** The page of one step. The address does not change, so the focus is moved to say that the page did. */
function Step({ title, moved, children }: { title: string; moved?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moved) return;
    window.scrollTo(0, 0);
    ref.current?.focus({ preventScroll: true });
  }, [moved]);
  return (
    <div ref={ref} tabIndex={-1} className="max-w-xl outline-none">
      <PageHeader title={title} />
      {children}
    </div>
  );
}

function ChooseFile({ onRead }: { onRead: (lists: ImportedList[]) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<'unreadable' | 'nothing' | null>(null);

  const read = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    setReading(true);
    try {
      const lists = await readGoogleExport(files);
      if (lists.length) onRead(lists);
      else setError('nothing');
    } catch {
      setError('unreadable');
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="space-y-5">
      <p>{t('places.import.intro')}</p>
      <ol className="space-y-3">
        {([1, 2, 3] as const).map((n) => (
          <li key={n} className="flex gap-3 rounded-2xl border bg-card p-4">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-full bg-accent font-semibold text-primary"
            >
              {n}
            </span>
            <div className="min-w-0">
              <p className="font-medium">{t(`places.import.step${n}`)}</p>
              <p className="text-sm text-muted-foreground">{t(`places.import.step${n}Hint`)}</p>
              {n === 1 ? (
                <Button asChild variant="outline" className="mt-2 h-auto min-h-11 max-w-full py-2 whitespace-normal">
                  <a href="https://takeout.google.com/" target="_blank" rel="noopener noreferrer">
                    <ArrowSquareOut aria-hidden weight="bold" className="size-5" />
                    {t('places.import.openTakeout')}
                    <span className="sr-only">{t('common.newTab')}</span>
                  </a>
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <input
        ref={input}
        type="file"
        multiple
        accept=".zip,.csv,.json,application/zip,application/x-zip-compressed,text/csv,text/comma-separated-values,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('places.import.choose')}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // The same file can be chosen again after an error.
          e.target.value = '';
          void read(files);
        }}
      />
      <button
        type="button"
        disabled={reading}
        onClick={() => input.current?.click()}
        className="flex min-h-36 w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed bg-accent/30 p-4 outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60 disabled:opacity-60"
      >
        <FileArrowUp aria-hidden weight="duotone" className="size-10 text-primary" />
        <span className="font-medium">{t(reading ? 'places.import.reading' : 'places.import.choose')}</span>
        <span className="text-sm text-muted-foreground">{t('places.import.formats')}</span>
      </button>
      {error ? (
        <p role="alert" className="text-destructive">
          {t(`places.import.${error}`)}
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">{t('places.import.privacy')}</p>
    </div>
  );
}

function PickPlaces({
  lists,
  onOtherFile,
  onDone,
}: {
  lists: ImportedList[];
  onOtherFile: () => void;
  onDone: (created: Created[]) => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [index, setIndex] = useState(0);
  return (
    <div className="space-y-5">
      {lists.length > 1 ? (
        <div className="space-y-2">
          <p id={`${uid}-list`} className="font-medium">
            {t('places.import.list')}
          </p>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={2}
            aria-labelledby={`${uid}-list`}
            value={String(index)}
            onValueChange={(v) => v && setIndex(Number(v))}
            className="flex w-full flex-wrap"
          >
            {lists.map((list, i) => (
              <ToggleGroupItem key={i} value={String(i)} className="h-11 w-auto max-w-full rounded-full px-4">
                <span className="truncate">{list.name ?? t('places.import.starred')}</span>
                <span className="text-muted-foreground tabular-nums">{list.places.length}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ) : null}
      <PickList key={index} places={lists[index]!.places} onDone={onDone} />
      <Button type="button" variant="ghost" className="h-11 w-full" onClick={onOtherFile}>
        {t('places.import.otherFile')}
      </Button>
    </div>
  );
}

function PickList({ places, onDone }: { places: ImportedPlace[]; onDone: (created: Created[]) => void }) {
  const { t } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const { tree, data: categories } = useCategoryTree();
  const [all, setAll] = useState<string>();
  const [own, setOwn] = useState<Record<number, string>>({});
  const [chosen, setChosen] = useState<Record<number, boolean>>({});
  const [shown, setShown] = useState(PAGE);
  const [missing, setMissing] = useState(false);
  // What a failed import had already saved: trying again goes on from there.
  const [saved, setSaved] = useState<ReadonlyMap<number, Created>>(new Map());
  const [existing, setExisting] = useState<boolean[]>([]);

  const checking = useMutation({
    mutationFn: async () => {
      const found: boolean[] = [];
      for (let i = 0; i < places.length; i += CHECK_SIZE) {
        const items = places.slice(i, i + CHECK_SIZE).map(({ name, coords }) => ({ name, coords }));
        found.push(...(await placesApi.importCheck({ items })).existing);
      }
      return found;
    },
    onSuccess: setExisting,
  });
  const { mutate: check } = checking;
  useEffect(() => check(), [check]);

  const usable = categories?.categories ?? [];
  const restaurant = usable.find((c) => c.nameKey === 'categories.ristorante' && !c.archived)?.id ?? '';
  const forAll = all ?? restaurant;
  const categoryOf = (i: number) => own[i] ?? guessCategoryByName(places[i]!.name, usable)?.id ?? forAll;
  const isChosen = (i: number) => !saved.has(i) && (chosen[i] ?? !existing[i]);
  const selected = places.map((_, i) => i).filter(isChosen);

  const importing = useMutation({
    mutationFn: async () => {
      const done = new Map(saved);
      for (const batch of batches(selected.map((i) => [i, itemOf(places[i]!, categoryOf(i))]))) {
        const { items } = await placesApi.import({ items: batch.map(([, item]) => item) });
        batch.forEach(([i], n) => done.set(i, items[n]!));
        setSaved(new Map(done));
      }
      return [...done.values()];
    },
    onSuccess: onDone,
    onSettled: () => invalidatePlaces(qc),
  });

  const submit = () => {
    if (selected.some((i) => !categoryOf(i))) {
      setMissing(true);
      document.getElementById(`${uid}-cat`)?.focus();
      return;
    }
    importing.mutate();
  };

  return (
    <div className="space-y-5">
      <FormField
        id={`${uid}-cat`}
        label={t('places.import.category')}
        hint={t('places.import.categoryHint')}
        error={missing && !forAll ? t('places.import.categoryMissing') : null}
      >
        {({ id, describedBy, invalid }) => (
          <CategorySelect id={id} value={forAll} onChange={setAll} invalid={invalid} describedBy={describedBy} />
        )}
      </FormField>

      <div className="flex min-h-11 items-center justify-between gap-2">
        <p aria-live="polite">{t('places.import.selected', { count: selected.length, total: places.length })}</p>
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          onClick={() => setChosen(Object.fromEntries(places.map((_, i) => [i, selected.length === 0])))}
        >
          {t(selected.length === 0 ? 'places.import.all' : 'places.import.none')}
        </Button>
      </div>

      <ul className="divide-y rounded-2xl border bg-card">
        {places.slice(0, shown).map((place, i) => {
          const present = existing[i] || saved.has(i);
          const PositionIcon = place.coords ? MapPin : WarningCircle;
          return (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
              <label className="flex min-h-11 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={isChosen(i)}
                  disabled={saved.has(i) || importing.isPending}
                  onChange={(e) => setChosen((c) => ({ ...c, [i]: e.target.checked }))}
                  className="size-6 shrink-0 accent-primary"
                />
                <span className="min-w-0">
                  <span className="block font-medium wrap-anywhere">{place.name}</span>
                  {place.city || place.notes ? (
                    <span className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
                      {[place.city, place.notes].filter(Boolean).join(' · ')}
                    </span>
                  ) : null}
                  <span className="flex items-center gap-1 text-sm text-muted-foreground">
                    {present ? (
                      <CheckCircle aria-hidden className="size-4" />
                    ) : (
                      <PositionIcon aria-hidden className="size-4" />
                    )}
                    {t(
                      present
                        ? 'places.import.existing'
                        : place.coords
                          ? 'places.import.withPosition'
                          : 'places.import.withoutPosition',
                    )}
                  </span>
                </span>
              </label>
              {isChosen(i) ? (
                <Select value={categoryOf(i)} onValueChange={(v) => setOwn((o) => ({ ...o, [i]: v }))}>
                  <SelectTrigger
                    aria-label={t('places.import.categoryOf', { name: place.name })}
                    className="ml-9 h-11 max-w-44 *:data-[slot=select-value]:truncate sm:ml-0"
                  >
                    <SelectValue placeholder={t('places.form.categoryPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    <CategoryOptions value={tree.byId.get(categoryOf(i))?.id ?? ''} />
                  </SelectContent>
                </Select>
              ) : null}
            </li>
          );
        })}
      </ul>
      {places.length > shown ? (
        <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setShown((n) => n + PAGE)}>
          {t('places.import.more', { count: Math.min(PAGE, places.length - shown) })}
        </Button>
      ) : null}

      {importing.isError ? (
        <p role="alert" className="text-destructive">
          {errorText(t, importing.error)} {saved.size ? t('places.import.partial', { count: saved.size }) : ''}
        </p>
      ) : null}
      <Button
        type="button"
        className="h-12 w-full text-base"
        disabled={selected.length === 0 || checking.isPending || importing.isPending}
        onClick={submit}
      >
        {importing.isPending ? t('places.import.saving') : t('places.import.submit', { count: selected.length })}
      </Button>
    </div>
  );
}

const itemOf = (place: ImportedPlace, categoryId: string): ImportItem => ({ ...place, categoryId });

/** In order, each within the server's limits. */
function batches(items: [number, ImportItem][]): [number, ImportItem][][] {
  const result: [number, ImportItem][][] = [];
  let bytes = Infinity;
  for (const entry of items) {
    const size = new TextEncoder().encode(JSON.stringify(entry[1])).length + 1;
    if (bytes + size > BATCH_BYTES || result.at(-1)!.length === BATCH_ITEMS) {
      result.push([]);
      bytes = 0;
    }
    result.at(-1)!.push(entry);
    bytes += size;
  }
  return result;
}

function Done({ created, onOtherList }: { created: Created[]; onOtherList: (() => void) | undefined }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const missing = created.filter((p) => !p.hasCoords);
  return (
    <Card className="items-center gap-3 px-5 py-8 text-center">
      <CheckCircle aria-hidden weight="duotone" className="size-16 text-primary" />
      <h2 className="font-heading text-2xl font-semibold">{t('places.import.done', { count: created.length })}</h2>
      <p className="text-pretty text-muted-foreground">
        {t('places.import.doneText')}{' '}
        {missing.length ? t('places.import.doneMissing', { count: missing.length }) : null}
      </p>
      <div className="flex w-full flex-col gap-2">
        <Button asChild className="h-11">
          <Link to="/da-visitare">{t('places.import.goToVisit')}</Link>
        </Button>
        {onOtherList ? (
          <Button type="button" variant="outline" className="h-11" onClick={onOtherList}>
            {t('places.import.otherList')}
          </Button>
        ) : null}
        {missing.length && !open ? (
          <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(true)}>
            {t('places.import.showMissing', { count: missing.length })}
          </Button>
        ) : null}
      </div>
      {open ? (
        <ul className="w-full divide-y rounded-2xl border text-left">
          {missing.map((place) => (
            <li key={place.id}>
              <Link
                to={`/luoghi/${place.id}/modifica`}
                className="flex min-h-11 items-center px-4 py-2 font-medium wrap-anywhere outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                {place.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
