export async function lmStudioFetch(input: string, init: RequestInit = {}, timeoutMs = 90_000): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('LM Studio request timed out'));
  }, timeoutMs);
  const forwardAbort = (): void => controller.abort(init.signal?.reason);
  init.signal?.addEventListener('abort', forwardAbort, { once: true });
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut)
      throw new Error(`LM Studio request timed out after ${Math.max(1, Math.ceil(timeoutMs / 1000))} seconds`, {
        cause: error,
      });
    if (controller.signal.aborted) throw new Error('LM Studio request was cancelled', { cause: error });
    throw error;
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener('abort', forwardAbort);
  }
}
