/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origin of a separately hosted Inkverse API, for example https://api.example.com. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
