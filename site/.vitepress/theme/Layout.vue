<script setup lang="ts">
import { useData } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';

const { frontmatter } = useData();
</script>

<template>
  <DefaultTheme.Layout>
    <template v-if="frontmatter.shot" #home-hero-image>
      <Shot :name="frontmatter.shot" :alt="frontmatter.shotAlt" eager />
    </template>
  </DefaultTheme.Layout>
</template>
