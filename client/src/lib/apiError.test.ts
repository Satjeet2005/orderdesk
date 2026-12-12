import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';
import { getApiError } from './apiError';

const config = {} as InternalAxiosRequestConfig;
const withResponse = (status: number, data: unknown) =>
  new AxiosError('fail', 'ERR', config, null, {
    status,
    data,
    statusText: '',
    headers: {},
    config,
  } as AxiosResponse);

describe('getApiError', () => {
  it('reads the standard error body', () => {
    const err = withResponse(409, {
      error: { code: 'CONFLICT', message: 'Record was updated', details: { id: 'x' } },
    });
    expect(getApiError(err)).toEqual({
      code: 'CONFLICT',
      message: 'Record was updated',
      details: { id: 'x' },
      status: 409,
    });
  });

  it('describes a network failure (no response)', () => {
    expect(getApiError(new AxiosError('Network Error')).code).toBe('NETWORK_ERROR');
  });

  it('falls back for non-standard bodies and non-axios errors', () => {
    expect(getApiError(withResponse(502, '<html>')).code).toBe('INTERNAL');
    expect(getApiError(new Error('boom')).code).toBe('UNKNOWN');
  });
});
