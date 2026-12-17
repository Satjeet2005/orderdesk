/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional API origin. Unset by default: the client uses relative /api/v1 URLs. */
  readonly VITE_API_URL?: string;
  /**
   * Where the live-update socket connects. Unset: the same origin as the page (the Vite dev proxy
   * forwards /socket.io). In production set it to the API itself: WebSockets do not pass the Vercel
   * rewrite that serves /api.
   */
  readonly VITE_SOCKET_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
