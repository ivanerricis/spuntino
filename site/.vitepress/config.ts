import { defineConfig, type DefaultTheme } from 'vitepress';

/**
 * Documentation site (GitHub Pages: the project is served under /spuntino/). Italian at the root, English under
 * /en/ with the same file names, so the language switch always lands on the same page.
 */
const REPO = 'https://github.com/ivanerricis/spuntino';
const BASE = '/spuntino/';

type Lang = 'it' | 'en';
type Page = [slug: string, it: string, en: string];
interface Section {
  dir: string;
  it: string;
  en: string;
  pages: Page[];
}

const GUIDE: Section = {
  dir: 'guide',
  it: 'Usare Spuntino',
  en: 'Using Spuntino',
  pages: [
    ['first-access', 'Il primo accesso', 'First sign-in'],
    ['two-factor', 'Verifica in due passaggi', 'Two-step verification'],
    ['sign-in', 'Accedere di nuovo', 'Signing in again'],
    ['places', 'I tuoi luoghi', 'Your places'],
    ['shared-lists', 'Liste condivise', 'Shared lists'],
    ['visits', 'Visite e voti', 'Visits and ratings'],
    ['achievements', 'Traguardi', 'Achievements'],
    ['search', 'Cercare e filtrare', 'Search and filters'],
    ['categories-trash', 'Categorie e cestino', 'Categories and trash'],
    ['profile-appearance', 'Profilo e aspetto', 'Profile and appearance'],
    ['security-data', 'Sicurezza e dati', 'Security and your data'],
    ['install-app', "Installare l'app", 'Installing the app'],
    ['faq', 'Domande frequenti', 'FAQ'],
  ],
};
const ADMIN: Section = {
  dir: 'admin',
  it: 'Amministrare',
  en: 'Administration',
  pages: [
    ['', 'Panoramica', 'Overview'],
    ['users', 'Utenti', 'Users'],
    ['categories-log', 'Categorie e registro', 'Categories and log'],
    ['maps', 'Mappe e locali in più', 'Maps and more places'],
    ['email', 'Email (SMTP)', 'Email (SMTP)'],
    ['backup', 'Backup', 'Backups'],
    ['nas', 'Copie sul NAS', 'Copies on a NAS'],
    ['cloud', 'Copie sul cloud', 'Copies in the cloud'],
    ['restore', 'Ripristino', 'Restore'],
    ['updates', 'Aggiornamenti', 'Updates'],
    ['commands', 'Comandi del server', 'Server commands'],
    ['emergencies', 'Emergenze e controlli', 'Emergencies and checks'],
  ],
};
const INSTALL: Section = {
  dir: 'install',
  it: 'Installare',
  en: 'Installation',
  pages: [
    ['', 'Cosa serve', 'What you need'],
    ['reach', "Raggiungere l'app", 'Reaching the app'],
    ['install', 'Installazione', 'Installation'],
    ['files', 'File e percorsi', 'Files and paths'],
    ['update', 'Aggiornare e tornare indietro', 'Update and roll back'],
    ['domain', 'Cambiare dominio', 'Changing domain'],
    ['server-security', 'Sicurezza del server', 'Server security'],
    ['troubleshooting', 'Problemi comuni', 'Troubleshooting'],
  ],
};
const SECURITY: Section = {
  dir: 'security',
  it: 'Sicurezza',
  en: 'Security',
  pages: [
    ['', 'Contromisure', 'Countermeasures'],
    ['limits', 'Limiti noti', 'Known limits'],
    ['report', 'Segnalare una vulnerabilità', 'Reporting a vulnerability'],
  ],
};
const SECTIONS = [GUIDE, ADMIN, INSTALL, SECURITY];

const prefix = (lang: Lang) => (lang === 'en' ? '/en' : '');
const link = (lang: Lang, s: Section, slug: string) => `${prefix(lang)}/${s.dir}/${slug}`;

const nav = (lang: Lang): DefaultTheme.NavItem[] =>
  SECTIONS.map((s) => ({
    text: s[lang],
    link: link(lang, s, s.pages[0]![0]),
    activeMatch: `^${prefix(lang)}/${s.dir}/`,
  }));

const sidebar = (lang: Lang): DefaultTheme.SidebarItem[] =>
  SECTIONS.map((s) => ({
    text: s[lang],
    items: s.pages.map(([slug, it, en]) => ({ text: lang === 'it' ? it : en, link: link(lang, s, slug) })),
  }));

const editLink = (text: string) => ({ pattern: `${REPO}/edit/main/site/:path`, text });

export default defineConfig({
  base: BASE,
  title: 'Spuntino',
  cleanUrls: true,
  lastUpdated: false,
  sitemap: { hostname: `https://ivanerricis.github.io${BASE}` },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${BASE}favicon.svg` }],
    ['meta', { name: 'theme-color', content: '#E8571F' }],
  ],
  themeConfig: {
    logo: { src: '/favicon.svg', alt: '' },
    socialLinks: [{ icon: 'github', link: REPO, ariaLabel: 'GitHub' }],
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: 'Cerca', buttonAriaLabel: 'Cerca nella documentazione' },
              modal: {
                displayDetails: 'Mostra i dettagli',
                resetButtonTitle: 'Cancella la ricerca',
                backButtonTitle: 'Chiudi la ricerca',
                noResultsText: 'Nessun risultato per',
                footer: {
                  selectText: 'per aprire',
                  selectKeyAriaLabel: 'Invio',
                  navigateText: 'per spostarti',
                  navigateUpKeyAriaLabel: 'Freccia su',
                  navigateDownKeyAriaLabel: 'Freccia giù',
                  closeText: 'per chiudere',
                  closeKeyAriaLabel: 'Esc',
                },
              },
            },
          },
        },
      },
    },
  },
  locales: {
    root: {
      label: 'Italiano',
      lang: 'it-IT',
      description: 'I tuoi posti, assaggiati e da assaggiare: guida a Spuntino, app self-hosted per salvare luoghi.',
      themeConfig: {
        nav: nav('it'),
        sidebar: sidebar('it'),
        outline: { level: [2, 3], label: 'In questa pagina' },
        editLink: editLink('Modifica questa pagina su GitHub'),
        docFooter: { prev: 'Precedente', next: 'Successiva' },
        darkModeSwitchLabel: 'Aspetto',
        lightModeSwitchTitle: 'Passa al tema chiaro',
        darkModeSwitchTitle: 'Passa al tema scuro',
        sidebarMenuLabel: 'Menu',
        returnToTopLabel: "Torna all'inizio",
        langMenuLabel: 'Cambia lingua',
        skipToContentLabel: 'Vai al contenuto',
        notFound: {
          title: 'Pagina non trovata',
          quote: 'Questo indirizzo non porta a nessun posto da assaggiare.',
          linkLabel: "Vai all'inizio",
          linkText: "Torna all'inizio",
        },
        footer: { message: `Software libero, licenza <a href="${REPO}/blob/main/LICENSE">AGPL-3.0</a>.` },
      },
    },
    en: {
      label: 'English',
      lang: 'en',
      description: 'Your places, tasted and to taste: the guide to Spuntino, a self-hosted app to save places.',
      themeConfig: {
        nav: nav('en'),
        sidebar: sidebar('en'),
        outline: { level: [2, 3], label: 'On this page' },
        editLink: editLink('Edit this page on GitHub'),
        footer: { message: `Free software, <a href="${REPO}/blob/main/LICENSE">AGPL-3.0</a> licence.` },
      },
    },
  },
  markdown: {
    container: {
      tipLabel: 'Consiglio',
      warningLabel: 'Attenzione',
      dangerLabel: 'Pericolo',
      infoLabel: 'Nota',
      detailsLabel: 'Dettagli',
    },
  },
});
