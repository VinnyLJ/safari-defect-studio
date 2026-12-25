import { ext } from './browser-api';

export const NATIVE_HOST_ID = 'com.local.defect-studio.Extension';
export const MAX_NATIVE_MESSAGE_BYTES = 16 * 1024;

export type NativeRequest =
  | { action: 'ping'; id?: string }
  | { action: 'open_host_app'; id?: string };

export interface NativeError {
  code: string;
  message: string;
}

export interface NativeResponse<T = unknown> {
  ok: boolean;
  id?: string;
  action?: string;
  data?: T;
  error?: NativeError;
}

export interface NativePingData {
  version: string;
  osVersion: string;
  capabilities: string[];
}

export async function sendNativeCommand<T = unknown>(
  req: NativeRequest,
  timeoutMs = 5000
): Promise<NativeResponse<T>> {
  let encodedLength = 0;
  try {
    encodedLength = new TextEncoder().encode(JSON.stringify(req)).byteLength;
  } catch {
    return {
      ok: false,
      id: req.id,
      error: { code: 'SERIALIZATION_ERROR', message: 'Could not serialize native request.' }
    };
  }

  if (encodedLength > MAX_NATIVE_MESSAGE_BYTES) {
    return {
      ok: false,
      id: req.id,
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: `Native request exceeds ${MAX_NATIVE_MESSAGE_BYTES} bytes.`
      }
    };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<NativeResponse<T>>((resolve) => {
    timer = setTimeout(() => {
      resolve({
        ok: false,
        id: req.id,
        error: { code: 'TIMEOUT', message: 'Native companion did not respond in time.' }
      });
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([
      ext.runtime.sendNativeMessage<NativeResponse<T>>(NATIVE_HOST_ID, req),
      timeoutPromise
    ]);
    if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean') {
      return {
        ok: false,
        id: req.id,
        error: { code: 'INVALID_RESPONSE', message: 'Unexpected response from native companion.' }
      };
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      id: req.id,
      error: {
        code: 'UNAVAILABLE',
        message: err instanceof Error ? err.message : 'Native companion unavailable.'
      }
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
