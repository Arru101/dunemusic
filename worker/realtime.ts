export type RealtimeEventType =
  | 'connected'
  | 'track:created'
  | 'favorite:updated'
  | 'play:updated'
  | 'playlist:updated'
  | 'lock:updated'
  | 'catalog:updated';

const encoder = new TextEncoder();
let monotonicVersion = Date.now();
let lastEventType: RealtimeEventType = 'connected';
let lastPayload: Record<string, unknown> = {};

export function getRealtimeVersion(): number {
  return monotonicVersion;
}

/**
 * Updates plain in-memory state only (never touches streams from other requests,
 * keeping Cloudflare Workers request contexts completely isolated).
 */
export function publishRealtimeEvent(type: RealtimeEventType, payload: Record<string, unknown> = {}) {
  monotonicVersion += 1;
  lastEventType = type;
  lastPayload = payload;
}

export function createSseResponse(signal?: AbortSignal): Response {
  let checkTimer: ReturnType<typeof setInterval> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const cleanup = () => {
    closed = true;
    if (checkTimer) {
      clearInterval(checkTimer);
      checkTimer = null;
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let lastSeenVersion = monotonicVersion;
      let ticksSincePing = 0;

      const safeEnqueue = (text: string) => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(text));
          return true;
        } catch {
          cleanup();
          return false;
        }
      };

      const safeClose = () => {
        if (closed) return;
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      if (signal) {
        if (signal.aborted) {
          safeClose();
          return;
        }
        signal.addEventListener('abort', safeClose, { once: true });
      }

      // Send connected frame only — never bleed last event from a prior request
      safeEnqueue(
        `retry: 5000\nevent: sync\ndata: ${JSON.stringify({
          type: 'connected',
          version: monotonicVersion,
          ts: Date.now(),
        })}\n\n`
      );

      checkTimer = setInterval(() => {
        if (closed) return;
        if (monotonicVersion !== lastSeenVersion) {
          lastSeenVersion = monotonicVersion;
          ticksSincePing = 0;
          safeEnqueue(
            `event: sync\ndata: ${JSON.stringify({
              type: lastEventType,
              version: lastSeenVersion,
              payload: lastPayload,
              ts: Date.now(),
            })}\n\n`
          );
          return;
        }

        ticksSincePing += 1;
        if (ticksSincePing >= 30) {
          ticksSincePing = 0;
          safeEnqueue(`: ping ${Date.now()}\n\n`);
        }
      }, 500);

      // Recycle cleanly before workerd's request timeout
      closeTimer = setTimeout(safeClose, 45_000);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      Connection: 'keep-alive',
    },
  });
}
