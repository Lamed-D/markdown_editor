/// <reference types="vite/client" />

/** App version from package.json, injected at build time. */
declare const __APP_VERSION__: string;

interface Window {
  editorAPI?: import('../preload/index').EditorAPI;
}

declare module 'mathjax/tex-svg.js?url' {
  const src: string;
  export default src;
}

declare module 'mathjax' {
  export function init(config?: Record<string, unknown>): Promise<unknown>;
}
