import { MagnifyingGlass, MapPinArea, Storefront } from '@phosphor-icons/react';
import { isVenue } from '@/lib/osm-category';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { GeocodeResult } from '@shared/profile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorText } from '@/lib/auth';
import { mapApi } from '@/lib/profile';

/**
 * Search by name or address on OpenStreetMap (through the server proxy, 1 request a second):
 * "Sorbillo Napoli" → venues and addresses to choose from. Only on submit, never while typing,
 * to respect the geocoder's usage policy.
 */
export function PlaceLookup({
  label,
  hint,
  onPick,
  initialQuery = '',
}: {
  label: string;
  hint?: string;
  onPick: (result: GeocodeResult) => void;
  initialQuery?: string;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [q, setQ] = useState(initialQuery);
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);

  const search = async () => {
    const query = q.trim();
    if (query.length < 3) {
      toast.error(t('map.lookupTooShort'));
      return;
    }
    setSearching(true);
    try {
      setResults((await mapApi.geocode(query)).results);
      requestAnimationFrame(() => statusRef.current?.focus());
    } catch (e) {
      toast.error(errorText(t, e));
    } finally {
      setSearching(false);
    }
  };

  return (
    // role="search" without a nested <form>: this sits inside the place form.
    <div role="search" className="space-y-2">
      <label htmlFor={`${uid}-q`} className="block text-base font-medium">
        {label}
      </label>
      {hint ? (
        <p id={`${uid}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Input
          id={`${uid}-q`}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          className="flex-1 text-base"
          value={q}
          aria-describedby={hint ? `${uid}-hint` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault(); // do not submit the surrounding form
              void search();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={() => void search()} disabled={searching}>
          <MagnifyingGlass aria-hidden weight="bold" className="size-5" />
          <span className="max-sm:sr-only">{searching ? t('map.searching') : t('map.lookupAction')}</span>
        </Button>
      </div>
      {results ? (
        <div className="space-y-1 rounded-xl border p-2">
          <p ref={statusRef} tabIndex={-1} role="status" className="px-2 py-1 text-sm font-medium outline-none">
            {results.length ? t('map.results', { count: results.length }) : t('map.noResults')}
          </p>
          <ul>
            {results.map((r) => {
              const IconCmp = isVenue(r) ? Storefront : MapPinArea;
              return (
                <li key={`${r.lat},${r.lng}`}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(r);
                      setResults(null);
                    }}
                    className="flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-2 text-left outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
                  >
                    <IconCmp aria-hidden weight="duotone" className="mt-0.5 size-5 shrink-0 text-primary" />
                    <span className="min-w-0">
                      {isVenue(r) ? <span className="block font-medium">{r.name}</span> : null}
                      <span className="block text-sm text-muted-foreground">{r.label}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="px-2 text-xs text-muted-foreground">{t('map.osmCredit')}</p>
        </div>
      ) : null}
    </div>
  );
}
