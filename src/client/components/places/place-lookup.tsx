import { MagnifyingGlass, MapPinArea, NavigationArrow, Storefront } from '@phosphor-icons/react';
import { isVenue } from '@/lib/osm-category';
import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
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
/** Longest wait before the one retry after a 429: a longer one is not worth it, Photon's data is enough. */
export const MAX_RETRY_WAIT_S = 2;

export interface PlaceLookupHandle {
  /** Closes the results, if open; says whether it did, so Escape can stop there. */
  closeResults: () => boolean;
}

/** A pause that ends early, with an error, when the signal aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((ok, ko) => {
    signal.throwIfAborted();
    const timer = setTimeout(ok, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      ko(new DOMException('Aborted', 'AbortError'));
    });
  });
}

/**
 * Photon (the public server) knows the kind of venue but not its cuisine, so a pizzeria would look like any
 * restaurant: the details of the same OpenStreetMap object come from Nominatim. Photon keeps name, position
 * and address, which the user just saw; Nominatim adds what Photon is missing.
 */
async function withDetails(r: GeocodeResult, cancel: AbortSignal): Promise<GeocodeResult> {
  if (!r.osm || (r.cuisine && r.phone && r.website)) return r;
  // One signal for both the time limit and a cancel from outside (unmount, Escape, another search).
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  cancel.addEventListener('abort', stop);
  const timeout = setTimeout(stop, DETAILS_TIMEOUT_MS);
  const ask = () => mapApi.details(r.osm!, ctrl.signal);
  try {
    let res;
    try {
      res = await ask();
    } catch (e) {
      // Nominatim allows one request a second for the whole instance: one more try after that second.
      if (!(e instanceof ApiRequestError) || e.status !== 429) throw e;
      const seconds = e.retryAfter ?? 1;
      if (seconds > MAX_RETRY_WAIT_S) throw e;
      await pause(1000 * seconds, ctrl.signal);
      res = await ask();
    }
    const d = res.result;
    if (!d) return r;
    return {
      ...r,
      kind: d.kind ?? r.kind,
      cuisine: d.cuisine ?? r.cuisine,
      ...(d.phone && !r.phone ? { phone: d.phone } : {}),
      ...(d.website && !r.website ? { website: d.website } : {}),
      address: r.address ?? d.address,
      city: r.city ?? d.city,
    };
  } catch {
    return r;
  } finally {
    clearTimeout(timeout);
    cancel.removeEventListener('abort', stop);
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
  ref,
}: {
  label: string;
  hint?: string;
  onPick: (result: GeocodeResult) => void;
  initialQuery?: string;
  /** Focus the field on mount: on the Add page searching is the first thing to do. */
  autoFocus?: boolean;
  /** For a surrounding dialog, which must know whether Escape is for the results or for itself. */
  ref?: Ref<PlaceLookupHandle>;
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
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<AbortController | null>(null);
  const searchRequest = useRef<AbortController | null>(null);
  const detailsRequest = useRef<AbortController | null>(null);
  /** Only what the user types asks for suggestions, not the initial value. */
  const typed = useRef(false);

  useEffect(() => {
    if (!suggestEnabled || !typed.current) return;
    const query = q.trim();
    if (query.length < 3) return;
    timer.current = setTimeout(() => {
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
    return () => clearTimeout(timer.current);
  }, [q, suggestEnabled, near]);

  /** Drops everything on its way: the suggestion still waiting to be sent, and every request. */
  const cancelPending = useCallback(() => {
    clearTimeout(timer.current);
    pending.current?.abort();
    searchRequest.current?.abort();
    detailsRequest.current?.abort();
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const closeResults = () => {
    if (!results) return false;
    cancelPending();
    typed.current = false; // a position arriving now must not bring them back
    setSearching(false);
    setPicking(false);
    setResults(null);
    document.getElementById(`${uid}-q`)?.focus();
    return true;
  };
  useImperativeHandle(ref, () => ({ closeResults }));

  const search = async () => {
    const query = q.trim();
    if (query.length < 3) {
      toast.error(t('map.lookupTooShort'));
      return;
    }
    cancelPending();
    typed.current = false; // a late suggestion must not replace these results
    const ctrl = new AbortController();
    searchRequest.current = ctrl;
    setPicking(false);
    setSearching(true);
    try {
      const res = await mapApi.geocode(query, near, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setResults(res.results);
      setSource('search');
      requestAnimationFrame(() => statusRef.current?.focus());
    } catch (e) {
      if (!ctrl.signal.aborted) toast.error(errorText(t, e));
    } finally {
      // A newer search owns the button now.
      if (searchRequest.current === ctrl) setSearching(false);
    }
  };

  const pick = async (r: GeocodeResult) => {
    cancelPending();
    typed.current = false;
    const ctrl = new AbortController();
    detailsRequest.current = ctrl;
    setSearching(false);
    setPicking(true);
    try {
      const full = source === 'suggest' ? await withDetails(r, ctrl.signal) : r;
      if (!ctrl.signal.aborted) onPick(full);
    } finally {
      if (!ctrl.signal.aborted) {
        setPicking(false);
        setResults(null);
      }
    }
  };

  return (
    // role="search" without a nested <form>: this sits inside the place form.
    <div
      role="search"
      className="space-y-2"
      onKeyDown={(e) => {
        // From the field, the results or their status line. preventDefault also keeps the browser from
        // clearing the text of a search field.
        if (e.key === 'Escape' && closeResults()) e.preventDefault();
      }}
    >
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
                    onClick={() => void pick(r)}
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
