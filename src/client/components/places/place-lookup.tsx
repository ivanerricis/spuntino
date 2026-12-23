import { MagnifyingGlass, MapPinArea, NavigationArrow, Storefront } from '@phosphor-icons/react';
import { isVenue } from '@/lib/osm-category';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { GeocodeResult } from '@shared/profile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiRequestError } from '@/lib/api';
import { errorText } from '@/lib/auth';
import { useNearby } from '@/lib/nearby';
import { mapApi, useMapConfig } from '@/lib/profile';

/** Pause in typing before asking for suggestions. */
const SUGGEST_DELAY_MS = 350;
/** Longest wait for Nominatim's details of a picked suggestion: after that Photon's data is enough. */
const DETAILS_TIMEOUT_MS = 3000;

/**
 * Photon (the public server) knows the kind of venue but not its cuisine, so a pizzeria would look like any
 * restaurant: the details of the same OpenStreetMap object come from Nominatim. Photon keeps name, position
 * and address, which the user just saw; Nominatim adds what Photon is missing.
 */
async function withDetails(r: GeocodeResult): Promise<GeocodeResult> {
  if (!r.osm || r.cuisine) return r;
  const signal = AbortSignal.timeout(DETAILS_TIMEOUT_MS);
  const ask = () => mapApi.details(r.osm!, signal);
  try {
    let res;
    try {
      res = await ask();
    } catch (e) {
      // Nominatim allows one request a second for the whole instance: one more try after that second.
      if (!(e instanceof ApiRequestError) || e.status !== 429) throw e;
      await new Promise((ok) => setTimeout(ok, 1000 * (e.retryAfter ?? 1)));
      res = await ask();
    }
    const d = res.result;
    if (!d) return r;
    return {
      ...r,
      kind: d.kind ?? r.kind,
      cuisine: d.cuisine,
      address: r.address ?? d.address,
      city: r.city ?? d.city,
    };
  } catch {
    return r;
  }
}

/**
 * Search by name or address on OpenStreetMap, through the server proxy.
 * While typing, suggestions come from Photon (built for it); the button and Enter search Nominatim,
 * whose usage policy forbids searching as you type.
 */
export function PlaceLookup({
  label,
  hint,
  onPick,
  initialQuery = '',
  autoFocus = false,
}: {
  label: string;
  hint?: string;
  onPick: (result: GeocodeResult) => void;
  initialQuery?: string;
  /** Focus the field on mount: on the Add page searching is the first thing to do. */
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const config = useMapConfig();
  const { near, canAsk, ask } = useNearby();
  const suggestEnabled = config.data?.suggestEnabled ?? false;
  const [q, setQ] = useState(initialQuery);
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [source, setSource] = useState<'suggest' | 'search'>('search');
  const [searching, setSearching] = useState(false);
  /** A suggestion was picked and its details are on their way. */
  const [picking, setPicking] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const pending = useRef<AbortController | null>(null);
  /** Only what the user types asks for suggestions, not the initial value. */
  const typed = useRef(false);

  useEffect(() => {
    if (!suggestEnabled || !typed.current) return;
    const query = q.trim();
    if (query.length < 3) return;
    const timer = setTimeout(() => {
      pending.current?.abort();
      const ctrl = new AbortController();
      pending.current = ctrl;
      mapApi
        .suggest(query, near, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setResults(res.results);
          setSource('suggest');
        })
        // Suggestions are a help, not a must: on errors (also 429) the button still works.
        .catch(() => undefined);
    }, SUGGEST_DELAY_MS);
    return () => clearTimeout(timer);
  }, [q, suggestEnabled, near]);

  useEffect(() => () => pending.current?.abort(), []);

  const search = async () => {
    const query = q.trim();
    if (query.length < 3) {
      toast.error(t('map.lookupTooShort'));
      return;
    }
    pending.current?.abort();
    typed.current = false; // a late suggestion must not replace these results
    setSearching(true);
    try {
      setResults((await mapApi.geocode(query, near)).results);
      setSource('search');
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
          autoFocus={autoFocus}
          className="flex-1 text-base"
          value={q}
          aria-describedby={hint ? `${uid}-hint` : undefined}
          onChange={(e) => {
            typed.current = true;
            setQ(e.target.value);
            // Text too short for suggestions: the old ones no longer match it.
            if (e.target.value.trim().length < 3 && source === 'suggest') {
              pending.current?.abort();
              setResults(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault(); // do not submit the surrounding form
              void search();
            } else if (e.key === 'Escape' && results) {
              e.preventDefault();
              pending.current?.abort();
              setResults(null);
            }
          }}
        />
        <Button type="button" variant="outline" onClick={() => void search()} disabled={searching}>
          <MagnifyingGlass aria-hidden weight="bold" className="size-5" />
          <span className="max-sm:sr-only">{searching ? t('map.searching') : t('map.lookupAction')}</span>
        </Button>
      </div>
      {canAsk ? (
        <Button
          type="button"
          variant="ghost"
          className="h-auto min-h-11 max-w-full px-2 text-left whitespace-normal"
          onClick={ask}
        >
          <NavigationArrow aria-hidden weight="duotone" className="size-5" />
          {t('map.nearbyFirst')}
        </Button>
      ) : null}
      {results ? (
        <div className="space-y-1 rounded-xl border p-2">
          <p ref={statusRef} tabIndex={-1} role="status" className="px-2 py-1 text-sm font-medium outline-none">
            {picking
              ? t('map.filling')
              : results.length
                ? t('map.results', { count: results.length })
                : t('map.noResults')}
          </p>
          <ul>
            {results.map((r) => {
              const IconCmp = isVenue(r) ? Storefront : MapPinArea;
              return (
                <li key={`${r.lat},${r.lng}`}>
                  <button
                    type="button"
                    disabled={picking}
                    onClick={async () => {
                      pending.current?.abort();
                      typed.current = false;
                      setPicking(true);
                      try {
                        onPick(source === 'suggest' ? await withDetails(r) : r);
                      } finally {
                        setPicking(false);
                        setResults(null);
                      }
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
          <p className="px-2 text-xs text-muted-foreground">
            {results.some((r) => r.source === 'overture')
              ? source === 'suggest'
                ? t('map.photonOvertureCredit')
                : t('map.osmOvertureCredit')
              : source === 'suggest'
                ? t('map.photonCredit')
                : t('map.osmCredit')}
          </p>
        </div>
      ) : null}
    </div>
  );
}
