/// <reference types="vite/client" />

declare const __TWAIN_MOCK__: boolean;

declare module '*?script' {
  const path: string;
  export default path;
}
