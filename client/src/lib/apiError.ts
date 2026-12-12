import axios from 'axios';
import type { ApiErrorBody } from '../types/api';

export interface NormalizedApiError {
  code: string;
  message: string;
  details?: unknown;
  status?: number;
}

// Turns anything thrown by an API call into the standard { code, message, details } shape.
export function getApiError(err: unknown): NormalizedApiError {
  if (axios.isAxiosError<ApiErrorBody>(err)) {
    const body = err.response?.data?.error;
    if (body) {
      return {
        code: body.code,
        message: body.message,
        details: body.details,
        status: err.response?.status,
      };
    }
    if (!err.response) {
      return { code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check your connection.' };
    }
    return { code: 'INTERNAL', message: 'Something went wrong.', status: err.response.status };
  }
  return { code: 'UNKNOWN', message: 'Something went wrong.' };
}
