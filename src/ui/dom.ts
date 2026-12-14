/** Element by id (the ids in index.html are fixed, so lookups do not fail). */
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
