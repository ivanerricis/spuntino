<script setup lang="ts">
import { useData, withBase } from 'vitepress';
import { computed } from 'vue';

/**
 * A screenshot of the app made by `pnpm docs:screenshots`, in the language of the page and in the theme of the
 * site. Only the visible one is downloaded: the other is display: none and lazy.
 */
const props = defineProps<{ name: string; alt: string; wide?: boolean; eager?: boolean }>();
const { lang } = useData();
const src = (theme: 'light' | 'dark') =>
  withBase(`/screenshots/${props.name}-${lang.value.startsWith('en') ? 'en' : 'it'}-${theme}.webp`);
const size = computed(() => (props.wide ? { width: 1280, height: 800 } : { width: 375, height: 760 }));
</script>

<template>
  <span class="shot" :class="{ 'shot-wide': wide }">
    <img class="shot-light" :src="src('light')" :alt="alt" v-bind="size" :loading="eager ? 'eager' : 'lazy'" />
    <img class="shot-dark" :src="src('dark')" :alt="alt" v-bind="size" loading="lazy" />
  </span>
</template>
