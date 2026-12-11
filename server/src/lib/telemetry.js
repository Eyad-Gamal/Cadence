const MAX_SECURITY_EVENTS = 30;
const MAX_ENDPOINTS = 120;
const MINUTES_WINDOW = 60;
const HOURS_WINDOW = 24;

export function anonymizeIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  let ip = rawIp.trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (ip === '::1') return '::1';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
    }
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}::x`;
  }
  return ip.slice(0, 24);
}

export function normalizeEndpointRoute(rawPath) {
  const pathOnly = String(rawPath || '/').split('?')[0];
  return pathOnly
    .replace(/\/rooms\/[A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{3}/gi, '/rooms/:code')
    .replace(/\/rooms\/[A-Za-z0-9]{9}(?=\/|$)/gi, '/rooms/:code')
    .replace(/\/files\/\d+(?=\/|$)/gi, '/files/:fileId')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

function emptyBucket() {
  return {
    httpRequests: 0,
    errors4xx: 0,
    errors5xx: 0,
    rateLimited: 0,
    authDenied: 0,
    socketEvents: 0,
    latencySumMs: 0,
    latencyCount: 0,
  };
}

function formatMinuteLabel(minuteIndex) {
  const d = new Date(minuteIndex * 60_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function formatHourLabel(hourIndex) {
  const d = new Date(hourIndex * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:00`;
}

export function createTelemetryCollector() {
  /** @type {Map<number, ReturnType<typeof emptyBucket>>} */
  const minuteBuckets = new Map();
  /** @type {Map<number, ReturnType<typeof emptyBucket>>} */
  const hourBuckets = new Map();
  /** @type {Map<string, { count: number, totalMs: number }>} */
  const endpoints = new Map();
  /** @type {Array<{ timestamp: string, code: string, target: string, ip: string }>} */
  const securityEvents = [];

  const totals = {
    totalRequests: 0,
    errors4xx: 0,
    errors5xx: 0,
    rateLimited: 0,
    authDenied: 0,
    totalSocketEvents: 0,
    latencySumMs: 0,
    latencyCount: 0,
  };

  function pruneBuckets(nowMs) {
    const minMinute = Math.floor(nowMs / 60_000) - (MINUTES_WINDOW + 2);
    for (const key of minuteBuckets.keys()) {
      if (key < minMinute) minuteBuckets.delete(key);
    }
    const minHour = Math.floor(nowMs / 3_600_000) - (HOURS_WINDOW + 2);
    for (const key of hourBuckets.keys()) {
      if (key < minHour) hourBuckets.delete(key);
    }
  }

  function getCurrentBuckets(nowMs = Date.now()) {
    const mKey = Math.floor(nowMs / 60_000);
    const hKey = Math.floor(nowMs / 3_600_000);
    let mBucket = minuteBuckets.get(mKey);
    if (!mBucket) {
      mBucket = emptyBucket();
      minuteBuckets.set(mKey, mBucket);
    }
    let hBucket = hourBuckets.get(hKey);
    if (!hBucket) {
      hBucket = emptyBucket();
      hourBuckets.set(hKey, hBucket);
    }
    if (minuteBuckets.size > MINUTES_WINDOW + 10 || hourBuckets.size > HOURS_WINDOW + 10) {
      pruneBuckets(nowMs);
    }
    return { mBucket, hBucket };
  }

  function recordSecurityEvent({ code, target, ip }) {
    securityEvents.push({
      timestamp: new Date().toISOString(),
      code: String(code || 'SECURITY_EVENT').slice(0, 64),
      target: normalizeEndpointRoute(String(target || '/')).slice(0, 140),
      ip: anonymizeIp(ip),
    });
    if (securityEvents.length > MAX_SECURITY_EVENTS) {
      securityEvents.shift();
    }
  }

  function recordSocketEvent() {
    const { mBucket, hBucket } = getCurrentBuckets();
    mBucket.socketEvents += 1;
    hBucket.socketEvents += 1;
    totals.totalSocketEvents += 1;
  }

  function recordHttpRequest({ method, path, statusCode, latencyMs, ip, alreadyLoggedSecurity }) {
    const { mBucket, hBucket } = getCurrentBuckets();
    const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? latencyMs : 0;

    mBucket.httpRequests += 1;
    hBucket.httpRequests += 1;
    totals.totalRequests += 1;

    mBucket.latencySumMs += safeLatency;
    mBucket.latencyCount += 1;
    hBucket.latencySumMs += safeLatency;
    hBucket.latencyCount += 1;
    totals.latencySumMs += safeLatency;
    totals.latencyCount += 1;

    if (statusCode >= 500) {
      mBucket.errors5xx += 1;
      hBucket.errors5xx += 1;
      totals.errors5xx += 1;
    } else if (statusCode >= 400) {
      mBucket.errors4xx += 1;
      hBucket.errors4xx += 1;
      totals.errors4xx += 1;
    }

    if (statusCode === 429) {
      mBucket.rateLimited += 1;
      hBucket.rateLimited += 1;
      totals.rateLimited += 1;
    }

    if (statusCode === 401 || statusCode === 403) {
      mBucket.authDenied += 1;
      hBucket.authDenied += 1;
      totals.authDenied += 1;
    }

    const routeKey = `${String(method || 'GET').toUpperCase()} ${normalizeEndpointRoute(path)}`;
    let ep = endpoints.get(routeKey);
    if (!ep) {
      if (endpoints.size >= MAX_ENDPOINTS) {
        const oldestKey = endpoints.keys().next().value;
        if (oldestKey) endpoints.delete(oldestKey);
      }
      ep = { count: 0, totalMs: 0 };
      endpoints.set(routeKey, ep);
    }
    ep.count += 1;
    ep.totalMs += safeLatency;

    if (!alreadyLoggedSecurity && (statusCode === 401 || statusCode === 403 || statusCode === 429)) {
      const code =
        statusCode === 429 ? 'RATE_LIMITED' : statusCode === 401 ? 'HTTP_401' : 'HTTP_403';
      recordSecurityEvent({ code, target: path, ip });
    }
  }

  function httpMiddleware() {
    return (req, res, next) => {
      const startNs = process.hrtime.bigint();
      res.on('finish', () => {
        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        recordHttpRequest({
          method: req.method,
          path: req.originalUrl || req.url,
          statusCode: res.statusCode,
          latencyMs: elapsedMs,
          ip: req.ip || req.socket?.remoteAddress || '',
          alreadyLoggedSecurity: Boolean(res.locals?._secEventRecorded),
        });
      });
      next();
    };
  }

  function getSnapshot(nowMs = Date.now()) {
    pruneBuckets(nowMs);
    const currentMinute = Math.floor(nowMs / 60_000);
    const currentHour = Math.floor(nowMs / 3_600_000);

    let requestsLast60m = 0;
    const series60m = [];
    for (let i = MINUTES_WINDOW - 1; i >= 0; i -= 1) {
      const key = currentMinute - i;
      const b = minuteBuckets.get(key);
      const requests = b ? b.httpRequests : 0;
      const errors = b ? b.errors4xx + b.errors5xx : 0;
      const socketEvents = b ? b.socketEvents : 0;
      requestsLast60m += requests;
      series60m.push({
        label: formatMinuteLabel(key),
        requests,
        errors,
        socketEvents,
      });
    }

    const series24h = [];
    for (let i = HOURS_WINDOW - 1; i >= 0; i -= 1) {
      const key = currentHour - i;
      const b = hourBuckets.get(key);
      series24h.push({
        label: formatHourLabel(key),
        requests: b ? b.httpRequests : 0,
        errors: b ? b.errors4xx + b.errors5xx : 0,
        socketEvents: b ? b.socketEvents : 0,
      });
    }

    const avgLatencyMs =
      totals.latencyCount > 0
        ? Math.round((totals.latencySumMs / totals.latencyCount) * 10) / 10
        : 0;

    const topEndpoints = Array.from(endpoints.entries())
      .map(([route, stats]) => ({
        route,
        count: stats.count,
        avgMs: stats.count > 0 ? Math.round((stats.totalMs / stats.count) * 10) / 10 : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    return {
      traffic: {
        totalRequests: totals.totalRequests,
        requestsLast60m,
        avgLatencyMs,
        errors4xx: totals.errors4xx,
        errors5xx: totals.errors5xx,
        rateLimited: totals.rateLimited,
        authDenied: totals.authDenied,
        totalSocketEvents: totals.totalSocketEvents,
        series60m,
        series24h,
      },
      topEndpoints,
      securityEvents: [...securityEvents].reverse(),
    };
  }

  return {
    httpMiddleware,
    recordHttpRequest,
    recordSocketEvent,
    recordSecurityEvent,
    getSnapshot,
  };
}
