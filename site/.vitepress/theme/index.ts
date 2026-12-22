import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';
import '@fontsource-variable/fredoka';
import '@fontsource-variable/nunito';
import '../../../src/client/styles/tokens.css';
import './style.css';
import Layout from './Layout.vue';
import Shot from './Shot.vue';

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component('Shot', Shot);
  },
} satisfies Theme;
