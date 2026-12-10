<script lang="ts">
  import { onMount } from "svelte";
  import ClassPicker from "./components/ClassPicker.svelte";
  import Feed from "./components/Feed.svelte";
  import Player from "./components/Player.svelte";
  import { location_, parseRoute, startRouter } from "./lib/router.svelte.ts";

  onMount(startRouter);
  const route = $derived(parseRoute(location_.path));
</script>

{#if route.name === "home"}
  <ClassPicker />
{:else if route.name === "class"}
  {#key route.cls}
    <Feed cls={route.cls} />
  {/key}
{:else if route.name === "lesson"}
  {#key `${route.cls}/${route.lesson}`}
    <Player cls={route.cls} lessonId={route.lesson} />
  {/key}
{:else}
  <main class="page">
    <h1>Seite nicht gefunden</h1>
    <p><a href="/">Zur Startseite</a></p>
  </main>
{/if}

<style>
  .page {
    max-width: 40rem;
    margin: 4rem auto;
    padding: 0 1rem;
  }
</style>
