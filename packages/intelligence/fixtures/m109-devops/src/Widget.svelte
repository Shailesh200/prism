<script lang="ts">
  import { format } from "../lib/util";
  export let name = "";
  const shown = format(name);
</script>

<p>{shown}</p>
