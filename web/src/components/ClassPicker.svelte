<script lang="ts">
  import { onMount } from "svelte";
  import type { ClassEntry } from "$model/data.ts";
  import { errorText, loadClasses, thumbUrl } from "../lib/api.ts";
  import { dateTimeLabel } from "../lib/format.ts";
  import { navigate } from "../lib/router.svelte.ts";
  import { getSession } from "../lib/session.ts";

  let status = $state<"loading" | "error" | "ready">("loading");
  let error = $state("");
  let classes = $state.raw<ClassEntry[]>([]);

  async function load() {
    status = "loading";
    try {
      const session = await getSession();
      if (session.fixedClass) {
        navigate(`/c/${encodeURIComponent(session.fixedClass)}/`, { replace: true });
        return;
      }
      classes = await loadClasses();
      status = "ready";
    } catch (e) {
      error = errorText(e);
      status = "error";
    }
  }
  onMount(() => {
    document.title = "Tafelarchiv";
    void load();
  });
</script>

<main>
  <h1>Tafelarchiv</h1>
  {#if status === "loading"}
    <div class="state" role="status"><div class="spinner"></div><p>Klassen werden geladen …</p></div>
  {:else if status === "error"}
    <div class="state">
      <p class="err">{error}</p>
      <button class="btn" onclick={load}>Erneut versuchen</button>
    </div>
  {:else if classes.length === 0}
    <div class="state"><p>Noch keine Klassen angelegt. Sobald an der Tafel gespeichert wird, erscheint die Klasse hier.</p></div>
  {:else}
    <p class="lead">Klasse wählen</p>
    <ul>
      {#each classes as c (c.id)}
        <li>
          <a href="/c/{encodeURIComponent(c.id)}/">
            <div class="thumb">
              {#if c.newest}
                <img src={thumbUrl(c.id, c.newest.board, c.newest.lesson)} alt="" loading="lazy" />
              {/if}
            </div>
            <div class="info">
              <strong>{c.id.toUpperCase()}</strong>
              <span>{c.lessons === 1 ? "1 Stunde" : `${c.lessons} Stunden`}</span>
              <span class="muted">{c.newest ? `Zuletzt: ${c.newest.title ?? dateTimeLabel(c.newest.start)}` : "Noch keine Stunden"}</span>
            </div>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  main {
    max-width: 72rem;
    margin: 0 auto;
    padding: 2rem 1rem 4rem;
  }
  h1 {
    margin: 0 0 0.25rem;
  }
  .lead {
    color: var(--muted);
    margin: 0 0 1.5rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
    gap: 1.25rem;
  }
  li a {
    display: block;
    color: inherit;
    text-decoration: none;
    background: var(--surface);
    border-radius: 1rem;
    overflow: hidden;
    box-shadow: var(--shadow);
    transition: box-shadow 0.15s;
  }
  li a:hover {
    box-shadow: var(--shadow-lg);
  }
  .thumb {
    aspect-ratio: 16 / 9;
    background: var(--track);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .info {
    display: grid;
    gap: 0.1rem;
    padding: 0.9rem 1rem 1rem;
  }
  .info strong {
    font-size: 1.3rem;
  }
  .muted {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .state {
    display: grid;
    justify-items: center;
    gap: 1rem;
    padding: 4rem 0;
    color: var(--muted);
    text-align: center;
  }
</style>
