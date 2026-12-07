/**
 * The tab's icon (`+layout.svelte`): greyed (`favicon-offline.svg`) while the page says it's offline
 * (`SessionView.offlineShown`), so a tab in the background shows it too.
 */
export const appIcon = $state({ offline: false });
