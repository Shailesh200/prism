<template>
  <main>
    <MyButton :label="title" />
    <my-button label="again" />
  </main>
</template>

<script setup lang="ts">
import MyButton from "./components/MyButton.vue";
import { format } from "../lib/util";

const title = format(" hi ");
function refresh(): string {
  return format(title);
}
</script>
