import {
  ArrowCounterClockwise,
  ArrowLeft,
  Check,
  Coffee,
  Desktop,
  Eyedropper,
  CloudMoon,
  Flower,
  FlowerLotus,
  Leaf,
  Moon,
  MoonStars,
  Sun,
  type Icon,
} from '@phosphor-icons/react';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { PlaceSummary } from '@shared/places';
import { PlaceCard } from '@/components/places/place-card';
import { useSyncChoice } from '@/lib/preferences-sync';
import { OptionRow } from '@/components/option-row';
import { PageHeader } from '@/components/page-header';
import { StarRating } from '@/components/places/star-rating';
import { RatingShapePicker } from '@/components/rating-shape-picker';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { PLACE_SORTS } from '@shared/places';
import { PALETTE } from '@/lib/palette';
import {
  ACCENTS,
  activePreset,
  CARD_FIELDS,
  NAV_CHOICES,
  LIST_VIEWS,
  MAPS_APPS,
  resetPreferences,
  setPreferences,
  THEME_PRESETS,
  usePreferences,
  useResolvedTheme,
  type CardField,
  type NavChoice,
  type Preferences,
  type TextSize,
  type ThemePref,
} from '@/lib/preferences';
import { SHAPE_ICONS } from '@/lib/rating-icons';
import { useArrowHeld } from '@/lib/use-arrow-held';
import { cn } from '@/lib/utils';

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <Card role="group" aria-labelledby={id} className="gap-3 px-5 py-5">
      <div>
        <h2 id={id} className="font-heading text-lg font-semibold">
          {title}
        </h2>
        {hint ? <p className="text-sm text-pretty text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </Card>
  );
}

/** Single-choice segmented control; ignores the "deselect" event Radix sends when the active item is pressed. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  wrap = false,
}: {
  label: string;
  value: T;
  /** Many options: rows of three separate buttons instead of one joined row. */
  wrap?: boolean;
  options: { value: T; label: string; icon?: Icon; sample?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      aria-label={label}
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      spacing={wrap ? 2 : 0}
      className={cn('w-full', wrap && 'auto-cols-auto grid-flow-row grid-cols-3')}
    >
      {options.map(({ value: v, label: l, icon: IconCmp, sample }) => (
        <ToggleGroupItem
          key={v}
          value={v}
          className="h-auto min-h-11 flex-col justify-center gap-1 px-1 py-2 whitespace-normal data-[state=on]:bg-accent"
        >
          {IconCmp ? <IconCmp aria-hidden weight={v === value ? 'fill' : 'regular'} className="size-5" /> : null}
          {sample ? (
            <span aria-hidden className={cn('font-heading leading-none font-semibold', sample)}>
              Aa
            </span>
          ) : null}
          <span className="text-xs leading-tight sm:text-sm">{l}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function AccentPicker({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const resolved = useResolvedTheme();
  const groupLabel = t('appearance.accent.label');
  const arrows = useArrowHeld();
  const choose = (value: string) => {
    if (value !== 'custom') setPreferences({ accent: value as Preferences['accent'] });
    // The hue chosen before; without one there is nothing to select until the picker gives a colour.
    else if (prefs.accentCustom) setPreferences({ accentCustom: prefs.accentCustom });
  };
  return (
    <RadioGroupPrimitive.Root
      value={prefs.accent}
      onValueChange={choose}
      aria-label={groupLabel}
      className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] justify-items-center gap-3"
      {...arrows.props}
    >
      {ACCENTS.map((name) => {
        const selected = prefs.accent === name;
        return (
          <RadioGroupPrimitive.Item
            key={name}
            value={name}
            aria-label={t(`appearance.accent.names.${name}`)}
            title={t(`appearance.accent.names.${name}`)}
            className={cn(
              'grid size-11 shrink-0 place-items-center rounded-full outline-none',
              'ring-offset-2 ring-offset-card focus-visible:ring-3 focus-visible:ring-ring/60',
              selected && 'ring-3 ring-foreground',
            )}
            style={{ backgroundColor: PALETTE[name][resolved] }}
          >
            {selected ? (
              <Check
                aria-hidden
                weight="bold"
                className={cn('size-5', resolved === 'dark' ? 'text-[#2A1A14]' : 'text-white')}
              />
            ) : null}
          </RadioGroupPrimitive.Item>
        );
      })}
      <CustomAccent prefs={prefs} arrowHeld={arrows.held} />
    </RadioGroupPrimitive.Root>
  );
}

/**
 * The last swatch; the chosen hue is made accessible in OKLCH. For the keyboard it is a radio like the others;
 * a tap lands on the invisible native colour input lying on top of it, which opens the picker by itself.
 */
function CustomAccent({ prefs, arrowHeld }: { prefs: Preferences; arrowHeld: { readonly current: boolean } }) {
  const { t } = useTranslation();
  const resolved = useResolvedTheme();
  const selected = prefs.accent === 'custom';
  const shown = selected ? (resolved === 'dark' ? prefs.customDark : prefs.customLight) : undefined;
  // Dragging in the native picker fires dozens of events a second: apply at most one per frame.
  const input = useRef<HTMLInputElement>(null);
  const openPicker = () => {
    if (!arrowHeld.current) input.current?.click();
  };
  const pending = useRef<string | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const pick = (hex: string) => {
    pending.current = hex;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (pending.current) setPreferences({ accentCustom: pending.current });
    });
  };
  return (
    <span className="relative size-11 shrink-0" title={t('appearance.accent.custom')}>
      <RadioGroupPrimitive.Item
        value="custom"
        aria-label={t('appearance.accent.customPick')}
        onClick={openPicker}
        onKeyDown={(e) => e.key === 'Enter' && openPicker()}
        className={cn(
          'grid size-11 place-items-center rounded-full outline-none',
          'ring-offset-2 ring-offset-card focus-visible:ring-3 focus-visible:ring-ring/60',
          selected
            ? 'ring-3 ring-foreground'
            : 'bg-[conic-gradient(from_0deg,#d93733,#9e6b06,#01873d,#3770df,#9958c5,#d2367c,#d93733)]',
        )}
        style={shown ? { backgroundColor: shown } : undefined}
      >
        {selected ? (
          <Check
            aria-hidden
            weight="bold"
            className={cn('size-5', resolved === 'dark' ? 'text-[#2A1A14]' : 'text-white')}
          />
        ) : (
          <Eyedropper aria-hidden weight="bold" className="size-5 text-white drop-shadow" />
        )}
      </RadioGroupPrimitive.Item>
      <input
        ref={input}
        type="color"
        tabIndex={-1}
        aria-hidden
        value={prefs.accentCustom ?? '#c55104'}
        onChange={(e) => pick(e.target.value)}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </span>
  );
}

function Preview() {
  const { t } = useTranslation();
  return (
    <Card aria-label={t('appearance.preview.label')} className="gap-3 px-5 py-5">
      <p className="text-sm font-semibold text-muted-foreground">{t('appearance.preview.label')}</p>
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-primary">
          <img src="/brand/spuntino-symbol.svg" alt="" width={28} height={28} className="size-7" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-heading text-lg font-semibold">{t('appearance.preview.place')}</h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary-fill px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
              <Check aria-hidden weight="bold" className="size-3.5" />
              {t('appearance.preview.status')}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t('appearance.preview.meta')}</p>
          <StarRating value={4} size={1} />
          <p className="text-pretty">{t('appearance.preview.review')}</p>
        </div>
      </div>
      <Button className="self-start">{t('appearance.preview.action')}</Button>
    </Card>
  );
}

/** Approximate swatch colours of each background (decorative only: the real tokens live in tokens.css). */
const SWATCH: Record<Exclude<ThemePref, 'system'>, { bg: string; card: string; family: 'light' | 'dark' }> = {
  light: { bg: '#FBF6F1', card: '#FFFFFF', family: 'light' },
  crema: { bg: '#F8EEE1', card: '#FFFCF7', family: 'light' },
  rosa: { bg: '#FFECF4', card: '#FFFAFC', family: 'light' },
  menta: { bg: '#E6F9F0', card: '#F7FEFA', family: 'light' },
  lavanda: { bg: '#F4F0FE', card: '#FCFBFF', family: 'light' },
  dark: { bg: '#1E1511', card: '#271D18', family: 'dark' },
  blu: { bg: '#0D1527', card: '#172136', family: 'dark' },
  nero: { bg: '#000000', card: '#17110E', family: 'dark' },
};

/** Ready-made looks: background, main colour and rating shape in one tap. */
function PresetPicker({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const active = activePreset(prefs);
  return (
    <RadioGroupPrimitive.Root
      value={active?.id ?? ''}
      onValueChange={(id) => {
        const preset = THEME_PRESETS.find((p) => p.id === id);
        if (preset) setPreferences({ theme: preset.theme, accent: preset.accent, rating: preset.rating });
      }}
      aria-label={t('appearance.presets.label')}
      className="grid grid-cols-2 gap-2 sm:grid-cols-4"
    >
      {THEME_PRESETS.map((preset) => {
        const selected = active?.id === preset.id;
        const Shape = SHAPE_ICONS[preset.rating];
        const look = SWATCH[preset.theme === 'system' ? 'light' : preset.theme];
        const primary = PALETTE[preset.accent][look.family];
        // "Classico" follows the device: half light, half dark.
        const background =
          preset.theme === 'system'
            ? `linear-gradient(135deg, ${SWATCH.light.bg} 50%, ${SWATCH.dark.bg} 50%)`
            : look.bg;
        return (
          <RadioGroupPrimitive.Item
            key={preset.id}
            value={preset.id}
            className={cn(
              'flex flex-col gap-2 rounded-2xl border p-2 text-left transition-colors outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60',
              selected && 'border-primary bg-accent',
            )}
          >
            <span
              aria-hidden
              className="relative block h-16 w-full overflow-hidden rounded-xl border"
              style={{ background }}
            >
              <span className="absolute top-2 left-2 h-5 w-3/5 rounded-md" style={{ background: look.card }} />
              <Shape weight="fill" className="absolute bottom-2 left-2 size-5" style={{ color: primary }} />
              <span
                className="absolute right-2 bottom-2 h-5 w-10 rounded-full"
                style={{ background: PALETTE[preset.accent].light }}
              />
            </span>
            <span className="flex min-h-6 items-center justify-between gap-1 px-1 text-sm font-medium">
              {t(`appearance.presets.${preset.id}`)}
              {selected ? <Check aria-hidden weight="bold" className="size-4 text-primary" /> : null}
            </span>
          </RadioGroupPrimitive.Item>
        );
      })}
    </RadioGroupPrimitive.Root>
  );
}

/** A labelled dropdown, for choices with too many or too long options to sit side by side. */
function PrefSelect<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint: string | null;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const uid = useId();
  return (
    <div className="space-y-2">
      <div>
        <label htmlFor={`${uid}-s`} className="font-medium">
          {label}
        </label>
        {hint ? (
          <p id={`${uid}-h`} className="text-sm text-pretty text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger
          id={`${uid}-s`}
          aria-describedby={hint ? `${uid}-h` : undefined}
          className="h-11 w-full text-base sm:max-w-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="min-h-11 text-base">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** List and maps preferences of this device: start page, default order, list view, maps app. */
function PlacesPrefs({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const field = (label: string, hint: string | null, control: ReactNode) => (
    <div className="space-y-2">
      <div>
        <p className="font-medium">{label}</p>
        {hint ? <p className="text-sm text-pretty text-muted-foreground">{hint}</p> : null}
      </div>
      {control}
    </div>
  );
  return (
    <div className="space-y-5">
      {field(
        t('appearance.places.start'),
        t('appearance.places.startHint'),
        <Choice
          label={t('appearance.places.start')}
          value={prefs.startPage}
          options={[
            { value: 'places', label: t('appearance.places.startPlaces') },
            { value: 'to_visit', label: t('appearance.places.startToVisit') },
          ]}
          onChange={(startPage) => setPreferences({ startPage })}
        />,
      )}
      <PrefSelect
        label={t('appearance.places.sort')}
        hint={null}
        value={prefs.sort}
        options={PLACE_SORTS.map((s) => ({ value: s, label: t(`places.sort.${s}`) }))}
        onChange={(sort) => setPreferences({ sort })}
      />
      <PrefSelect
        label={t('appearance.places.view')}
        hint={t('places.view.hint')}
        value={prefs.listView}
        options={LIST_VIEWS.map((v) => ({
          value: v,
          label: v === 'auto' ? t('places.view.auto') : t('places.view.columns', { count: Number(v) }),
        }))}
        onChange={(listView) => setPreferences({ listView })}
      />
      <PrefSelect
        label={t('appearance.places.maps')}
        hint={t('appearance.places.mapsHint')}
        value={prefs.maps}
        options={MAPS_APPS.map((m) => ({ value: m, label: t(`map.apps.${m}`) }))}
        onChange={(maps) => setPreferences({ maps })}
      />
    </div>
  );
}

/** The same choices on every device of the account, or only here. */
function SyncSection() {
  const { t } = useTranslation();
  const sync = useSyncChoice();
  return (
    <Card className="px-5 py-5">
      <OptionRow
        label={t('appearance.sync.label')}
        hint={t('appearance.sync.hint')}
        checked={sync.on}
        onChange={sync.setOn}
      />
    </Card>
  );
}

/** What the places show in the lists, with one of them to see it. */
function CardFieldsPrefs({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const sample: PlaceSummary = {
    id: 'sample',
    name: t('appearance.preview.place'),
    categoryId: '',
    status: 'visited',
    city: t('appearance.cards.sampleCity'),
    rating: 4.5,
    lastVisitedOn: null,
    visitCount: 3,
    hasCoords: false,
    tags: [t('appearance.cards.sampleTag')],
    cover: null,
    createdAt: '',
    updatedAt: '',
  };
  const toggle = (field: CardField, on: boolean) =>
    setPreferences({ cardFields: CARD_FIELDS.filter((f) => (f === field ? on : prefs.cardFields.includes(f))) });
  return (
    <>
      {/* Only to look at: not a place to open. */}
      <ul inert aria-hidden>
        <PlaceCard
          place={sample}
          category={undefined}
          categoryName={t('appearance.cards.sampleCategory')}
          onVisit={() => undefined}
        />
      </ul>
      <div className="divide-y">
        {CARD_FIELDS.map((field) => (
          <OptionRow
            key={field}
            label={t(`appearance.cards.${field}`)}
            checked={prefs.cardFields.includes(field)}
            onChange={(on) => toggle(field, on)}
            className="py-1"
          />
        ))}
      </div>
    </>
  );
}

/** The two places of the bottom bar that are up to the user; choosing what the other one has swaps them. */
function NavPrefs({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const options = NAV_CHOICES.map((v) => ({ value: v, label: t(`appearance.nav.choices.${v}`) }));
  const choose = (slot: 'navSecond' | 'navFourth', value: NavChoice) => {
    const other = slot === 'navSecond' ? 'navFourth' : 'navSecond';
    setPreferences(prefs[other] === value ? { [slot]: value, [other]: prefs[slot] } : { [slot]: value });
  };
  return (
    <div className="space-y-4">
      {(['navSecond', 'navFourth'] as const).map((slot) => (
        <PrefSelect
          key={slot}
          label={t(`appearance.nav.${slot}`)}
          hint={null}
          value={prefs[slot]}
          options={options}
          onChange={(v) => choose(slot, v)}
        />
      ))}
      <OptionRow
        label={t('appearance.nav.labels')}
        hint={t('appearance.nav.labelsHint')}
        checked={prefs.navWords === 'show'}
        onChange={(on) => setPreferences({ navWords: on ? 'show' : 'hide' })}
      />
    </div>
  );
}

export function AppearancePage() {
  const { t } = useTranslation();
  const prefs = usePreferences();

  const themeOptions: { value: ThemePref; label: string; icon: Icon }[] = [
    {
      value: 'system',
      label: t('appearance.theme.system'),
      icon: Desktop,
    },
    { value: 'light', label: t('appearance.theme.light'), icon: Sun },
    { value: 'crema', label: t('appearance.theme.crema'), icon: Coffee },
    { value: 'rosa', label: t('appearance.theme.rosa'), icon: Flower },
    { value: 'menta', label: t('appearance.theme.menta'), icon: Leaf },
    { value: 'lavanda', label: t('appearance.theme.lavanda'), icon: FlowerLotus },
    { value: 'dark', label: t('appearance.theme.dark'), icon: Moon },
    { value: 'blu', label: t('appearance.theme.blu'), icon: CloudMoon },
    { value: 'nero', label: t('appearance.theme.nero'), icon: MoonStars },
  ];
  const samples: Record<TextSize, string> = { sm: 'text-sm', md: 'text-base', lg: 'text-lg', xl: 'text-xl' };
  const textOptions = (['sm', 'md', 'lg', 'xl'] as const).map((v) => ({
    value: v,
    label: t(`appearance.text.${v}`),
    sample: samples[v],
  }));

  return (
    <>
      <Button asChild variant="ghost" className="mb-2 -ml-3 text-muted-foreground hover:text-foreground">
        <Link to="/impostazioni">
          <ArrowLeft aria-hidden className="size-5" />
          {t('appearance.back')}
        </Link>
      </Button>
      <PageHeader title={t('appearance.title')}>{t('appearance.intro')}</PageHeader>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div className="space-y-4">
          <SyncSection />

          <Section title={t('appearance.presets.label')} hint={t('appearance.presets.hint')}>
            <PresetPicker prefs={prefs} />
          </Section>

          <Section title={t('appearance.theme.label')}>
            <Choice
              label={t('appearance.theme.label')}
              wrap
              value={prefs.theme}
              options={themeOptions}
              onChange={(theme) => setPreferences({ theme })}
            />
          </Section>

          <Section title={t('appearance.accent.label')} hint={t('appearance.accent.hint')}>
            <AccentPicker prefs={prefs} />
          </Section>

          <Section title={t('appearance.rating.label')} hint={t('appearance.rating.intro')}>
            <RatingShapePicker prefs={prefs} />
          </Section>

          <Section title={t('appearance.text.label')}>
            <Choice
              label={t('appearance.text.label')}
              value={prefs.text}
              options={textOptions}
              onChange={(text) => setPreferences({ text })}
            />
          </Section>

          <Section title={t('appearance.density.label')} hint={t('appearance.density.hint')}>
            <Choice
              label={t('appearance.density.label')}
              value={prefs.density}
              options={[
                { value: 'comfortable', label: t('appearance.density.comfortable') },
                { value: 'compact', label: t('appearance.density.compact') },
              ]}
              onChange={(density) => setPreferences({ density })}
            />
          </Section>

          <Section title={t('appearance.cards.label')} hint={t('appearance.cards.hint')}>
            <CardFieldsPrefs prefs={prefs} />
          </Section>

          <Section title={t('appearance.nav.label')} hint={t('appearance.nav.hint')}>
            <NavPrefs prefs={prefs} />
          </Section>

          <Section title={t('appearance.places.label')}>
            <PlacesPrefs prefs={prefs} />
          </Section>

          <Section title={t('appearance.access.label')}>
            <div className="divide-y">
              <OptionRow
                label={t('appearance.access.contrast')}
                hint={t('appearance.access.contrastHint')}
                checked={prefs.contrast === 'high'}
                onChange={(on) => setPreferences({ contrast: on ? 'high' : 'normal' })}
              />
              <OptionRow
                label={t('appearance.access.motion')}
                hint={t('appearance.access.motionHint')}
                checked={prefs.motion === 'reduce'}
                onChange={(on) => setPreferences({ motion: on ? 'reduce' : 'system' })}
              />
              <OptionRow
                label={t('appearance.access.font')}
                hint={t('appearance.access.fontHint')}
                checked={prefs.font === 'hyperlegible'}
                onChange={(on) => setPreferences({ font: on ? 'hyperlegible' : 'default' })}
              />
            </div>
          </Section>

          <Button
            variant="outline"
            onClick={() => {
              resetPreferences();
              toast.success(t('appearance.resetDone'));
            }}
          >
            <ArrowCounterClockwise aria-hidden className="size-5" />
            {t('appearance.reset')}
          </Button>
        </div>

        <div className="lg:sticky lg:top-6">
          <Preview />
        </div>
      </div>
    </>
  );
}
