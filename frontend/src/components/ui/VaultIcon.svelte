<script lang="ts">
  interface Props {
    size?: string;
  }

  let { size = 'h-4 w-4' }: Props = $props();
</script>

<svg class="{size} shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path
    fill-rule="evenodd"
    clip-rule="evenodd"
    d="M12 2.4 4.5 5.4v5.7c0 4.75 3.15 9.1 7.5 10.4 4.35-1.3 7.5-5.65 7.5-10.4V5.4L12 2.4Zm-.95 10.03a2.15 2.15 0 1 1 1.9 0v3.22a.95.95 0 0 1-1.9 0v-3.22Z"
  />
</svg>
