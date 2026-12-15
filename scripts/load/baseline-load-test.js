/* ==========================================================================
   GRAVITY AI Healthcare — Baseline Load Test (100 Virtual Users x 60 Seconds)
   Runs safely against an isolated local Node.js + Express + Mongo wire server
   so production Render Free tier and Atlas DB are never flooded or throttled.
   ========================================================================== */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const ExcelJS = require(path.resolve(__dirname, '..', '..', 'scripts', 'security', 'node_modules', 'exceljs'));

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const OUTPUT_DIR = path.join(ROOT_DIR, 'Vulnerability Test Results');

const VIRTUAL_USERS = parseInt(process.env.LOAD_VUS || '100', 10);
const DURATION_MS = parseInt(process.env.LOAD_DURATION_MS || '60000', 10);
const TARGET_URL = (process.env.TARGET_URL || '').trim().replace(/\/+$/, '');

function createHttpAgent(maxSockets) {
  return new http.Agent({ keepAlive: true, maxSockets });
}

function measureHttpGet(urlObj, headers, agent) {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    const req = http.request(
      {
        hostname: urlObj.hostname,
        port: urlObj.port,
        path: urlObj.pathname + urlObj.search,
        method: 'GET',
        headers,
        agent
      },
      (res) => {
        res.on('data', () => {});
        res.on('end', () => {
          const latencyMs = Number(process.hrtime.bigint() - startNs) / 1e6;
          resolve({ status: res.statusCode, latencyMs, error: null });
        });
      }
    );
    req.on('error', (err) => {
      const latencyMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      resolve({ status: 0, latencyMs, error: err.message });
    });
    req.setTimeout(10000, () => {
      req.destroy(new Error('Request timeout'));
    });
    req.end();
  });
}

function summarizeLatencies(samples) {
  if (samples.length === 0) {
    return { minMs: 0, avgMs: 0, maxMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  return {
    minMs: Number(sorted[0].toFixed(2)),
    avgMs: Number((sum / sorted.length).toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    p50Ms: Number(pct(0.5).toFixed(2)),
    p95Ms: Number(pct(0.95).toFixed(2)),
    p99Ms: Number(pct(0.99).toFixed(2))
  };
}

async function runLoadBenchmark() {
  if (TARGET_URL && !TARGET_URL.includes('127.0.0.1') && !TARGET_URL.includes('localhost')) {
    throw new Error('Safety guard: refusing to run 100-VU sustained flood against external production URL.');
  }

  process.env.NODE_ENV = 'test';
  process.env.USE_MEMORY_DB = 'false';
  process.env.ALLOW_MEMORY_DB_FALLBACK = 'true';
  process.env.JWT_SECRET = 'load_test_isolated_jwt_secret_key_min_32_chars';

  const { connectDB, disconnectDB } = require(path.join(BACKEND_DIR, 'config', 'db'));
  const { createApp } = require(path.join(BACKEND_DIR, 'server'));

  await connectDB();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const agent = createHttpAgent(VIRTUAL_USERS * 2);

  try {
    // Seed 1 synthetic patient & diagnostic baseline records for realistic DB-backed reads
    const pwd = `Load!${crypto.randomBytes(6).toString('hex')}`;
    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Load Baseline User', email: `load_${Date.now()}@example.com`, password: pwd })
    }).then((r) => r.json());
    const token = signup.token;

    await fetch(`${baseUrl}/api/diagnostics/wound/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ woundType: 'diabetic-ulcer', lengthCm: 3.5, widthCm: 2.5, depthCm: 0.4 })
    });
    await fetch(`${baseUrl}/api/diagnostics/cardiac/assess`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ age: 55, cvf: 8.5, bnp: 320, lvef: 52 })
    });

    const targets = [
      { name: 'GET /api/health', url: new URL(`${baseUrl}/api/health`), headers: {} },
      { name: 'GET /api/dashboard/summary', url: new URL(`${baseUrl}/api/dashboard/summary`), headers: { Authorization: `Bearer ${token}` } },
      { name: 'GET /api/reports', url: new URL(`${baseUrl}/api/reports`), headers: { Authorization: `Bearer ${token}` } }
    ];

    const latencies = [];
    const statusCounts = {};
    const endpointBreakdown = new Map();
    let errorCount = 0;

    console.log(`Starting Baseline Load Test: ${VIRTUAL_USERS} virtual users for ${DURATION_MS / 1000}s against ${baseUrl}...`);
    const startedAt = Date.now();
    const endAt = startedAt + DURATION_MS;

    const worker = async (vuIndex) => {
      let iter = vuIndex;
      while (Date.now() < endAt) {
        const target = targets[iter % targets.length];
        iter += 1;
        const res = await measureHttpGet(target.url, target.headers, agent);
        latencies.push(res.latencyMs);
        statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
        if (res.status < 200 || res.status >= 400) errorCount += 1;

        if (!endpointBreakdown.has(target.name)) {
          endpointBreakdown.set(target.name, { latencies: [], count: 0, errors: 0 });
        }
        const entry = endpointBreakdown.get(target.name);
        entry.latencies.push(res.latencyMs);
        entry.count += 1;
        if (res.status < 200 || res.status >= 400) entry.errors += 1;
      }
    };

    await Promise.all(Array.from({ length: VIRTUAL_USERS }, (_, idx) => worker(idx)));
    const actualDurationSec = (Date.now() - startedAt) / 1000;
    const totalRequests = latencies.length;
    const rps = Number((totalRequests / actualDurationSec).toFixed(2));
    const stats = summarizeLatencies(latencies);

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    const jsonOut = {
      virtualUsers: VIRTUAL_USERS,
      durationSeconds: Number(actualDurationSec.toFixed(2)),
      targetEnvironment: 'Isolated Local Express + Mongoose Wire Server (rateLimiters skipped in NODE_ENV=test)',
      totalRequests,
      requestsPerSecond: rps,
      errorCount,
      statusCounts,
      latency: stats,
      endpoints: Array.from(endpointBreakdown.entries()).map(([ep, data]) => ({
        endpoint: ep,
        requests: data.count,
        errors: data.errors,
        ...summarizeLatencies(data.latencies)
      }))
    };

    fs.writeFileSync(path.join(OUTPUT_DIR, 'load-baseline-results.json'), JSON.stringify(jsonOut, null, 2), 'utf8');

    const mdReport = `# Baseline Load Test Report (${VIRTUAL_USERS} Virtual Users × 60 Seconds)

- **Target Environment:** Isolated Local Node.js + Express + Mongoose Server (\`127.0.0.1\`, avoiding production Render Free tier DoS / Atlas throttling)
- **Virtual Users (Concurrent Workers):** ${VIRTUAL_USERS}
- **Measured Test Duration:** ${jsonOut.durationSeconds}s
- **Workload Mix:** Equal rotation across \`GET /api/health\`, \`GET /api/dashboard/summary\` (authenticated JWT + DB aggregation), and \`GET /api/reports\` (authenticated JWT + DB query)

## Headline Metrics

| Metric | Measured Result |
| :--- | :--- |
| **Total Requests Completed** | ${totalRequests} |
| **Requests per Second (RPS)** | **${rps} req/sec** |
| **Average Response Time** | **${stats.avgMs} ms** |
| **Minimum Response Time** | **${stats.minMs} ms** |
| **Maximum Response Time** | **${stats.maxMs} ms** |
| **P95 Response Time** | ${stats.p95Ms} ms |
| **HTTP 200 Success Count** | ${statusCounts['200'] || 0} |
| **Non-2xx / Failed Requests** | ${errorCount} |

## Per-Endpoint Latency Breakdown

| Endpoint | Requests | Errors | Min (ms) | Avg (ms) | P95 (ms) | Max (ms) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${jsonOut.endpoints.map((e) => `| \`${e.endpoint}\` | ${e.requests} | ${e.errors} | ${e.minMs} | ${e.avgMs} | ${e.p95Ms} | ${e.maxMs} |`).join('\n')}

> **Production Rate-Limiting Note:** In \`NODE_ENV=production\` on Render, \`apiLimiter\` (\`backend/middleware/rateLimiters.js\`) intentionally enforces \`300 requests / 15 min\` per IP across \`/api\` to prevent automated abuse, returning HTTP \`429\` once exceeded. This baseline load benchmark ran in \`NODE_ENV=test\` locally to measure raw Express + Mongoose capacity without hitting external Render infrastructure.
`;

    fs.writeFileSync(path.join(OUTPUT_DIR, 'baseline-load-report.md'), mdReport, 'utf8');

    // Export Excel summary for Load Benchmark too
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Baseline Load Summary');
    ws.columns = [
      { header: 'Metric', key: 'metric', width: 34 },
      { header: 'Value', key: 'value', width: 28 }
    ];
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    });
    [
      { metric: 'Virtual Users', value: VIRTUAL_USERS },
      { metric: 'Test Duration (sec)', value: jsonOut.durationSeconds },
      { metric: 'Total Requests', value: totalRequests },
      { metric: 'Requests Per Second (RPS)', value: rps },
      { metric: 'Average Response Time (ms)', value: stats.avgMs },
      { metric: 'Minimum Response Time (ms)', value: stats.minMs },
      { metric: 'Maximum Response Time (ms)', value: stats.maxMs },
      { metric: 'P95 Response Time (ms)', value: stats.p95Ms },
      { metric: 'Errors (non-2xx/3xx)', value: errorCount }
    ].forEach((r) => ws.addRow(r));

    const ws2 = wb.addWorksheet('Endpoint Breakdown');
    ws2.columns = [
      { header: 'Endpoint', key: 'endpoint', width: 32 },
      { header: 'Requests', key: 'requests', width: 14 },
      { header: 'Errors', key: 'errors', width: 12 },
      { header: 'Min (ms)', key: 'minMs', width: 14 },
      { header: 'Avg (ms)', key: 'avgMs', width: 14 },
      { header: 'P95 (ms)', key: 'p95Ms', width: 14 },
      { header: 'Max (ms)', key: 'maxMs', width: 14 }
    ];
    ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws2.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0891B2' } };
    });
    jsonOut.endpoints.forEach((e) => ws2.addRow(e));
    await wb.xlsx.writeFile(path.join(OUTPUT_DIR, 'baseline-load-results.xlsx'));

    console.log(`LOAD_TEST_COMPLETE VUs=${VIRTUAL_USERS} Duration=${jsonOut.durationSeconds}s Total=${totalRequests} RPS=${rps} Avg=${stats.avgMs}ms Min=${stats.minMs}ms Max=${stats.maxMs}ms Errors=${errorCount}`);
  } finally {
    agent.destroy();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
  }
}

runLoadBenchmark().catch((err) => {
  console.error('[LOAD TEST FAILED]', err);
  process.exit(1);
});
