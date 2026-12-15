import {
  ArrowCounterClockwise,
  ArrowLeft,
  Check,
  Desktop,
  Eyedropper,
  Moon,
  Sun,
  type Icon,
} from '@phosphor-icons/react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page-header';
import { StarRating } from '@/components/places/star-rating';
import { RatingShapePicker } from '@/components/rating-shape-picker';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { PALETTE } from '@/lib/palette';
import {
  ACCENTS,
  resetPreferences,
  setPreferences,
  usePreferences,
  useResolvedTheme,
  type Preferences,
  type TextSize,
  type ThemePref,
} from '@/lib/preferences';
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
}: {
  label: string;
  value: T;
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
      className="w-full"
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

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <label htmlFor={id} className="flex-1 cursor-pointer">
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function AccentPicker({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const resolved = useResolvedTheme();
  const groupLabel = t('appearance.accent.label');
  return (
    <div
      role="radiogroup"
      aria-label={groupLabel}
      className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] justify-items-center gap-3"
    >
      {ACCENTS.map((name) => {
        const selected = prefs.accent === name;
        return (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={t(`appearance.accent.names.${name}`)}
            title={t(`appearance.accent.names.${name}`)}
            onClick={() => setPreferences({ accent: name })}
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
          </button>
        );
      })}
      <CustomAccent prefs={prefs} />
    </div>
  );
}

/** The 11th swatch: a native colour input styled as a swatch; the chosen hue is made accessible in OKLCH. */
function CustomAccent({ prefs }: { prefs: Preferences }) {
  const { t } = useTranslation();
  const resolved = useResolvedTheme();
  const selected = prefs.accent === 'custom';
  const shown = selected ? (resolved === 'dark' ? prefs.customDark : prefs.customLight) : undefined;
  // Dragging in the native picker fires dozens of events a second: apply at most one per frame.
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
    <label
      title={t('appearance.accent.custom')}
      className={cn(
        'relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full',
        'ring-offset-2 ring-offset-card has-focus-visible:ring-3 has-focus-visible:ring-ring/60',
        selected
          ? 'ring-3 ring-foreground'
          : 'bg-[conic-gradient(from_0deg,#d93733,#9e6b06,#01873d,#3770df,#9958c5,#d2367c,#d93733)]',
      )}
      style={shown ? { backgroundColor: shown } : undefined}
    >
      <input
        type="color"
        role="radio"
        aria-checked={selected}
        aria-label={t('appearance.accent.customPick')}
        value={prefs.accentCustom ?? '#c55104'}
        onChange={(e) => pick(e.target.value)}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
      {selected ? (
        <Check
          aria-hidden
          weight="bold"
          className={cn('size-5', resolved === 'dark' ? 'text-[#2A1A14]' : 'text-white')}
        />
      ) : (
        <Eyedropper aria-hidden weight="bold" className="size-5 text-white drop-shadow" />
      )}
    </label>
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
            <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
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
    { value: 'dark', label: t('appearance.theme.dark'), icon: Moon },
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
          <Section title={t('appearance.theme.label')}>
            <Choice
              label={t('appearance.theme.label')}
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

          <Section title={t('appearance.access.label')}>
            <div className="divide-y">
              <SwitchRow
                label={t('appearance.access.contrast')}
                hint={t('appearance.access.contrastHint')}
                checked={prefs.contrast === 'high'}
                onChange={(on) => setPreferences({ contrast: on ? 'high' : 'normal' })}
              />
              <SwitchRow
                label={t('appearance.access.motion')}
                hint={t('appearance.access.motionHint')}
                checked={prefs.motion === 'reduce'}
                onChange={(on) => setPreferences({ motion: on ? 'reduce' : 'system' })}
              />
              <SwitchRow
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
