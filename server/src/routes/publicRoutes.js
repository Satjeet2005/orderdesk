import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import {
  emptyBody,
  emptyQuery,
  formKeyParams,
  idempotencyHeaders,
  submissionBody,
} from '../validators/publicSchemas.js';
import * as pub from '../controllers/publicController.js';
import { findPublicBusiness, formNotFound } from '../services/publicFormService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { defineRoute, publicRoute } from './routeMeta.js';

// Resolves the form once per request. Runs BEFORE the per-form limiter so random keys cannot fill
// the limiter's memory with entries for forms that do not exist.
const loadForm = asyncHandler(async (req, _res, next) => {
  const business = await findPublicBusiness(req.params.formKey);
  if (!business) throw formNotFound();
  req.publicBusiness = business;
  next();
});

export function createPublicRouter({ publicLimiters }) {
  const router = Router();

  defineRoute(
    router,
    'get',
    '/forms/:formKey',
    publicRoute(),
    validate({ params: formKeyParams, query: emptyQuery, body: emptyBody }),
    loadForm,
    pub.getForm,
  );
  defineRoute(
    router,
    'post',
    '/forms/:formKey/submissions',
    publicRoute(),
    publicLimiters.ip,
    validate({
      params: formKeyParams,
      query: emptyQuery,
      headers: idempotencyHeaders,
      body: submissionBody,
    }),
    loadForm,
    publicLimiters.form,
    pub.submit,
  );
  return router;
}
