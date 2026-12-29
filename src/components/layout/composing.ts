/** Screens with their own bar at the bottom (new and edit bill or quotation) hide the tab bar, like the compose screens of a phone app. */
export const isComposing = (pathname: string) => /^\/(bills|quotations)\/(create|[^/]+\/edit)$/.test(pathname);
