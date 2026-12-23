/**
 * Spuntino's illustrations: small scenes drawn with the theme colours (card, foreground, the accent the user
 * picked, the rating gold), so they follow light, dark, high contrast and every main colour by themselves.
 * Always decorative: aria-hidden, the text next to them says everything. Fixed aspect ratio, so the space is
 * reserved before they paint (no layout shift). No animation.
 */
import type { SVGProps } from 'react';

type ArtProps = Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'children'>;

function Art({ wide = false, ...props }: Omit<SVGProps<SVGSVGElement>, 'viewBox'> & { wide?: boolean }) {
  return (
    <svg
      viewBox={wide ? '0 0 240 120' : '0 0 240 180'}
      aria-hidden
      focusable="false"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    />
  );
}

/** Places: folded map + pin with the check. */
export function PlacesArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <path
        d="M44 72 L92 58 L148 72 L196 58 V138 L148 152 L92 138 L44 152 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M92 58 V138 M148 72 V152" fill="none" stroke="var(--foreground)" strokeWidth={2} strokeOpacity={0.35} />
      <path
        d="M58 136 C72 112 96 132 112 112 S128 96 140 102"
        fill="none"
        stroke="var(--primary)"
        strokeWidth={3.5}
        strokeDasharray="1 8"
      />
      <path
        d="M150 116 C150 116 126 92 126 74 A24 24 0 1 1 174 74 C174 92 150 116 150 116 Z"
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={150} cy={74} r={12} fill="var(--card)" />
      <path d="M144 74 L148.5 78.5 L157 69.5" fill="none" stroke="var(--primary)" strokeWidth={3.5} />
      <path d="M62 44 V54 M57 49 H67 M196 30 V38 M192 34 H200" fill="none" stroke="var(--primary)" strokeWidth={3} />
    </Art>
  );
}

/** To visit: notepad with empty boxes + bookmark. */
export function ToVisitArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <rect
        x={68}
        y={36}
        width={104}
        height={124}
        rx={12}
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M90 36 V28 M120 36 V28 M150 36 V28" fill="none" stroke="var(--foreground)" strokeWidth={4} />
      <rect x={84} y={66} width={16} height={16} rx={4} fill="none" stroke="var(--foreground)" strokeWidth={3} />
      <rect x={84} y={94} width={16} height={16} rx={4} fill="none" stroke="var(--foreground)" strokeWidth={3} />
      <rect x={84} y={122} width={16} height={16} rx={4} fill="none" stroke="var(--foreground)" strokeWidth={3} />
      <path
        d="M110 74 H150 M110 102 H142 M110 130 H146"
        fill="none"
        stroke="var(--foreground)"
        strokeOpacity={0.3}
        strokeWidth={6}
      />
      <path d="M146 30 H166 V70 L156 62 L146 70 Z" fill="var(--primary)" stroke="var(--foreground)" strokeWidth={3} />
      <path
        d="M196 76 L199.5 84 L208 85 L201.5 90.5 L203.5 99 L196 94.5 L188.5 99 L190.5 90.5 L184 85 L192.5 84 Z"
        fill="var(--star)"
        stroke="var(--foreground)"
        strokeWidth={2.5}
      />
      <path d="M44 64 V72 M40 68 H48" fill="none" stroke="var(--primary)" strokeWidth={3} />
    </Art>
  );
}

/** Trash: clean bin with sparkles. */
export function TrashArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <path
        d="M86 78 H154 L147 148 Q146 156 138 156 H102 Q94 156 93 148 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path
        d="M108 92 L110 142 M120 92 V142 M132 92 L130 142"
        fill="none"
        stroke="var(--foreground)"
        strokeOpacity={0.3}
        strokeWidth={3}
      />
      <path
        d="M106 64 V58 Q106 52 112 52 H128 Q134 52 134 58 V64"
        fill="none"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <rect
        x={76}
        y={64}
        width={88}
        height={14}
        rx={7}
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path
        d="M62 50 Q64 60 74 62 Q64 64 62 74 Q60 64 50 62 Q60 60 62 50 Z"
        fill="var(--star)"
        stroke="var(--foreground)"
        strokeWidth={2}
      />
      <path d="M182 84 Q183.5 91 190 92 Q183.5 93 182 100 Q180.5 93 174 92 Q180.5 91 182 84 Z" fill="var(--primary)" />
      <path d="M176 40 Q177 46 182 47 Q177 48 176 54 Q175 48 170 47 Q175 46 176 40 Z" fill="var(--star)" />
    </Art>
  );
}

/** No results: plate + magnifier with a question mark. */
export function NoResultsArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <ellipse cx={104} cy={134} rx={62} ry={18} fill="var(--card)" stroke="var(--foreground)" strokeWidth={3} />
      <ellipse
        cx={104}
        cy={132}
        rx={40}
        ry={10}
        fill="none"
        stroke="var(--foreground)"
        strokeOpacity={0.3}
        strokeWidth={2}
      />
      <circle cx={86} cy={131} r={2.5} fill="var(--primary)" />
      <circle cx={98} cy={135} r={2} fill="var(--primary)" />
      <circle cx={112} cy={130} r={2.5} fill="var(--star)" />
      <path d="M166 100 L190 124" fill="none" stroke="var(--foreground)" strokeWidth={12} />
      <path d="M166 100 L190 124" fill="none" stroke="var(--primary)" strokeWidth={6} />
      <circle cx={146} cy={78} r={30} fill="var(--card)" stroke="var(--foreground)" strokeWidth={3} />
      <circle cx={146} cy={78} r={23} fill="none" stroke="var(--primary)" strokeOpacity={0.35} strokeWidth={3} />
      <path
        d="M138 72 Q138 63 146 63 Q154 63 154 70.5 Q154 76 146 79 V84"
        fill="none"
        stroke="var(--primary)"
        strokeWidth={4}
      />
      <circle cx={146} cy={92} r={2.8} fill="var(--primary)" />
    </Art>
  );
}

/** Achievements: medal with the check. */
export function AchievementsArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <path d="M96 26 H116 L130 78 H110 Z" fill="var(--primary)" stroke="var(--foreground)" strokeWidth={3} />
      <path
        d="M144 26 H124 L110 78 H130 Z"
        fill="var(--primary)"
        fillOpacity={0.6}
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={120} cy={112} r={38} fill="var(--star)" stroke="var(--foreground)" strokeWidth={3} />
      <circle cx={120} cy={112} r={27} fill="var(--card)" stroke="var(--foreground)" strokeWidth={2.5} />
      <path d="M107 112 L116 121 L134 102" fill="none" stroke="var(--primary)" strokeWidth={6} />
      <rect x={56} y={60} width={8} height={8} rx={2} fill="var(--primary)" transform="rotate(20 60 64)" />
      <rect x={176} y={70} width={8} height={8} rx={2} fill="var(--star)" transform="rotate(-25 180 74)" />
      <circle cx={186} cy={132} r={4} fill="var(--primary)" />
      <circle cx={52} cy={128} r={3.5} fill="var(--star)" />
    </Art>
  );
}

/** Categories: tags. */
export function CategoriesArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <path
        d="M96 48 H140 L182 90 L150 122 L96 68 Z"
        fill="var(--primary)"
        fillOpacity={0.55}
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M64 70 H116 L166 120 L128 158 L64 94 Z" fill="var(--card)" stroke="var(--foreground)" strokeWidth={3} />
      <circle cx={86} cy={86} r={7} fill="var(--accent)" stroke="var(--foreground)" strokeWidth={3} />
      <path d="M86 79 C82 60 66 52 52 58" fill="none" stroke="var(--foreground)" strokeWidth={2.5} />
      <path d="M112 112 L122 122 M104 124 L116 136" fill="none" stroke="var(--primary)" strokeWidth={5} />
    </Art>
  );
}

/** Login: a little table. */
export function LoginArt(props: ArtProps) {
  return (
    <Art wide {...props}>
      <ellipse cx={120} cy={104} rx={104} ry={12} fill="var(--accent)" />
      <path
        d="M34 70 H72 V90 Q72 104 58 104 H48 Q34 104 34 90 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M72 76 Q84 76 84 85 Q84 94 72 94" fill="none" stroke="var(--foreground)" strokeWidth={3} />
      <path
        d="M46 60 Q42 54 46 48 M58 60 Q54 54 58 48"
        fill="none"
        stroke="var(--primary)"
        strokeOpacity={0.7}
        strokeWidth={3}
      />
      <path d="M94 44 Q120 32 146 44 L120 104 Z" fill="var(--star)" stroke="var(--foreground)" strokeWidth={3} />
      <path d="M92 44 Q120 30 148 44" fill="none" stroke="var(--foreground)" strokeWidth={3} />
      <path d="M94 44 Q120 32 146 44" fill="none" stroke="var(--primary)" strokeOpacity={0.5} strokeWidth={6} />
      <circle cx={114} cy={58} r={6} fill="var(--primary)" />
      <circle cx={128} cy={72} r={5} fill="var(--primary)" />
      <circle cx={117} cy={84} r={4} fill="var(--primary)" />
      <path
        d="M174 70 H202 L188 104 Z"
        fill="var(--star)"
        fillOpacity={0.7}
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path
        d="M180 82 L196 78 M184 92 L193 90"
        fill="none"
        stroke="var(--foreground)"
        strokeOpacity={0.35}
        strokeWidth={2}
      />
      <circle
        cx={188}
        cy={60}
        r={16}
        fill="var(--primary)"
        fillOpacity={0.85}
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={160} cy={26} r={13} fill="var(--primary-fill)" stroke="var(--foreground)" strokeWidth={3} />
      <path d="M154 26 L158.5 30.5 L166.5 21.5" fill="none" stroke="var(--primary-foreground)" strokeWidth={3.5} />
    </Art>
  );
}

/** Welcome: hand-off of a map with a heart. */
export function WelcomeArt(props: ArtProps) {
  return (
    <Art wide {...props}>
      <ellipse cx={120} cy={104} rx={104} ry={12} fill="var(--accent)" />
      <path
        d="M62 40 L102 30 L138 40 L178 30 V96 L138 106 L102 96 L62 106 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M102 30 V96 M138 40 V106" fill="none" stroke="var(--foreground)" strokeOpacity={0.35} strokeWidth={2} />
      <path
        d="M74 92 C88 72 104 88 118 70 S140 56 156 62"
        fill="none"
        stroke="var(--primary)"
        strokeWidth={3.5}
        strokeDasharray="1 8"
      />
      <path
        d="M160 70 C160 70 146 56 146 46 A14 14 0 1 1 174 46 C174 56 160 70 160 70 Z"
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={160} cy={46} r={6} fill="var(--card)" />
      <path
        d="M76 52 C76 46 84 44 86 50 C88 44 96 46 96 52 C96 58 86 64 86 64 C86 64 76 58 76 52 Z"
        fill="var(--star)"
        stroke="var(--foreground)"
        strokeWidth={2.5}
      />
      <path d="M30 40 V50 M25 45 H35 M210 64 V72 M206 68 H214" fill="none" stroke="var(--primary)" strokeWidth={3} />
    </Art>
  );
}

/** Email steps: a letter with Spuntino's pin coming out of its envelope. */
export function MailArt(props: ArtProps) {
  return (
    <Art wide {...props}>
      <ellipse cx={120} cy={106} rx={104} ry={11} fill="var(--accent)" />
      <path d="M76 52 L120 22 L164 52 V104 H76 Z" fill="var(--star)" stroke="var(--foreground)" strokeWidth={3} />
      <rect x={88} y={14} width={64} height={70} rx={6} fill="var(--card)" stroke="var(--foreground)" strokeWidth={3} />
      <path
        d="M120 56 C120 56 107 43 107 34 A13 13 0 1 1 133 34 C133 43 120 56 120 56 Z"
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={120} cy={34} r={5} fill="var(--card)" />
      <path
        d="M76 52 L120 82 L164 52 V98 Q164 104 158 104 H82 Q76 104 76 98 Z"
        fill="var(--star)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M79 102 L108 75 M161 102 L132 75" fill="none" stroke="var(--foreground)" strokeWidth={3} />
      <path d="M28 74 C40 60 50 84 62 70" fill="none" stroke="var(--primary)" strokeWidth={3.5} strokeDasharray="1 8" />
      <path d="M186 40 V50 M181 45 H191 M206 72 V80 M202 76 H210" fill="none" stroke="var(--primary)" strokeWidth={3} />
    </Art>
  );
}

/** New password: a padlock and its key. */
export function PasswordArt(props: ArtProps) {
  return (
    <Art wide {...props}>
      <ellipse cx={120} cy={106} rx={104} ry={11} fill="var(--accent)" />
      <path
        d="M82 54 V38 A20 20 0 0 1 122 38 V54 H112 V38 A10 10 0 0 0 92 38 V54 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <rect
        x={68}
        y={52}
        width={68}
        height={54}
        rx={12}
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path
        d="M102 70 A6 6 0 0 1 105 81 L107 92 H97 L99 81 A6 6 0 0 1 102 70 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={2.5}
      />
      <path
        d="M171 86 V48 H181 V86 Z M181 50 H192 V58 H187 V64 H192 V72 H181"
        fill="var(--star)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={176} cy={90} r={15} fill="var(--star)" stroke="var(--foreground)" strokeWidth={3} />
      <circle cx={176} cy={90} r={5} fill="var(--card)" stroke="var(--foreground)" strokeWidth={2.5} />
      <path d="M40 46 V56 M35 51 H45 M150 24 V32 M146 28 H154" fill="none" stroke="var(--primary)" strokeWidth={3} />
    </Art>
  );
}

/** Not found: lost pin. */
export function NotFoundArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <ellipse cx={120} cy={150} rx={44} ry={8} fill="var(--foreground)" fillOpacity={0.12} />
      <path
        d="M40 132 C60 100 30 76 64 70 S96 112 84 128 S60 150 92 150"
        fill="none"
        stroke="var(--primary)"
        strokeWidth={3.5}
        strokeDasharray="1 8"
      />
      <path
        d="M120 146 C120 146 88 112 88 86 A32 32 0 1 1 152 86 C152 112 120 146 120 146 Z"
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <circle cx={120} cy={86} r={17} fill="var(--card)" />
      <path
        d="M113 81 Q113 74 120 74 Q127 74 127 80 Q127 84.5 120 87 V91"
        fill="none"
        stroke="var(--primary)"
        strokeWidth={3.5}
      />
      <circle cx={120} cy={97} r={2.4} fill="var(--primary)" />
      <path
        d="M176 56 V66 M171 61 H181 M188 104 V110 M185 107 H191"
        fill="none"
        stroke="var(--primary)"
        strokeWidth={3}
      />
    </Art>
  );
}

/** Offline: cloud with the wifi crossed. */
export function OfflineArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <path
        d="M72 128 Q50 128 50 108 Q50 88 72 88 Q74 62 102 60 Q122 46 142 62 Q170 58 176 86 Q194 90 194 108 Q194 128 172 128 Z"
        fill="var(--card)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M98 100 Q122 80 146 100" fill="none" stroke="var(--foreground)" strokeOpacity={0.35} strokeWidth={5} />
      <path d="M108 110 Q122 98 136 110" fill="none" stroke="var(--foreground)" strokeOpacity={0.35} strokeWidth={5} />
      <circle cx={122} cy={118} r={4} fill="var(--foreground)" fillOpacity={0.35} />
      <path d="M96 76 L150 128" fill="none" stroke="var(--card)" strokeWidth={10} />
      <path d="M96 76 L150 128" fill="none" stroke="var(--primary)" strokeWidth={5} />
    </Art>
  );
}

/** Server down: unplugged. */
export function ServerDownArt(props: ArtProps) {
  return (
    <Art {...props}>
      <circle cx={120} cy={94} r={74} fill="var(--accent)" />
      <path d="M30 96 H72" fill="none" stroke="var(--foreground)" strokeWidth={5} />
      <rect x={72} y={80} width={30} height={32} rx={8} fill="var(--card)" stroke="var(--foreground)" strokeWidth={3} />
      <path d="M102 88 H114 M102 104 H114" fill="none" stroke="var(--foreground)" strokeWidth={4} />
      <rect
        x={138}
        y={76}
        width={34}
        height={40}
        rx={9}
        fill="var(--primary)"
        stroke="var(--foreground)"
        strokeWidth={3}
      />
      <path d="M138 88 H130 M138 104 H130" fill="none" stroke="var(--foreground)" strokeWidth={4} />
      <path d="M172 96 H210" fill="none" stroke="var(--foreground)" strokeWidth={5} />
      <path
        d="M120 62 L122 72 M104 66 L110 74 M136 66 L131 74 M120 130 L122 120 M104 126 L110 118 M136 126 L131 118"
        fill="none"
        stroke="var(--star)"
        strokeWidth={3.5}
      />
    </Art>
  );
}
