import { AppError } from '../utils/AppError.js';
import { hasUnsafeKey } from '../validators/common.js';

// Usage: validate({ params, query, body, headers }) with Zod schemas.
// Schemas should be z.strictObject so unknown keys (e.g. ?category[$ne]=x) are rejected.
// Parsed headers go to req.validatedHeaders (req.headers itself is left untouched).
export function validate(schemas) {
  return (req, _res, next) => {
    const issues = [];
    for (const part of ['params', 'query', 'body', 'headers']) {
      const schema = schemas[part];
      if (!schema) continue;
      if (part !== 'headers' && hasUnsafeKey(req[part])) {
        issues.push({ path: part, message: 'Keys may not start with "$" or contain "."' });
        continue;
      }
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        for (const i of result.error.issues) {
          issues.push({ path: [part, ...i.path].join('.'), message: i.message });
        }
        continue;
      }
      // Express 4 allows reassigning req.query; keep parsed (coerced) values.
      if (part === 'headers') req.validatedHeaders = result.data;
      else req[part] = result.data;
    }
    if (issues.length > 0) {
      return next(new AppError('VALIDATION_ERROR', 'Request validation failed', issues));
    }
    next();
  };
}
