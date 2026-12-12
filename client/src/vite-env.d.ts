/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional API origin. Unset by default: the client uses relative /api/v1 URLs. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
