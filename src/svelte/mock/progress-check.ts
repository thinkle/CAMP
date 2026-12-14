// Browser regression fixture: malformed worker counts must never reach native progress.value.
import Progress from '../Progress.svelte';
const host = document.getElementById('cases')!;
for (const [value, max] of [[undefined, undefined], [NaN, 100], [Infinity, 100], [3, 10], [0, 0]]) {
  new Progress({ target: host, props: { value, max } });
}
