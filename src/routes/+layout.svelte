<script lang="ts">
  import '../app.css';
  import SaveStatusBanner from '$lib/components/app/SaveStatusBanner.svelte';

  const { children } = $props();
</script>

{@render children()}
<SaveStatusBanner />
