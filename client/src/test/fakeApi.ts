import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { http } from '../api/http';

export interface FakeResult {
  status: number;
  data?: unknown;
}
export type FakeHandler = (config: InternalAxiosRequestConfig) => FakeResult | Promise<FakeResult>;

// Replaces the network under the real axios instance (interceptors included) with handlers
// keyed like "GET /orders/mine". Unknown routes answer 404.
export function installFakeApi(handlers: Record<string, FakeHandler>) {
  const calls: string[] = [];

  http.defaults.adapter = async (config) => {
    const key = `${config.method?.toUpperCase()} ${config.url}`;
    calls.push(key);
    const handler = handlers[key];
    const result = handler ? await handler(config) : { status: 404, data: {} };

    const response: AxiosResponse = {
      data: result.data,
      status: result.status,
      statusText: String(result.status),
      headers: {},
      config,
    };
    if (result.status >= 200 && result.status < 300) return response;
    throw new AxiosError(
      `Request failed with status code ${result.status}`,
      'ERR_BAD_REQUEST',
      config,
      null,
      response,
    );
  };

  return {
    calls,
    count: (key: string) => calls.filter((c) => c === key).length,
  };
}

export const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
