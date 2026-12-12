const STATUS_BY_CODE = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  // Logged in, but must set a new password before using anything else (see accountGate).
  PASSWORD_CHANGE_REQUIRED: 403,
  // The public form's render token is too old: the page fetches a fresh one and retries.
  FORM_EXPIRED: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  // A lead already holds the maximum number of notes and call logs.
  NOTE_LIMIT_REACHED: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS_BY_CODE[code] ?? 500;
    this.details = details;
  }
}
