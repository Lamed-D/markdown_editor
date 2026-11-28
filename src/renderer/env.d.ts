/// <reference types="vite/client" />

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
