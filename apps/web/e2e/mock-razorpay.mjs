// Tiny fake Razorpay API for local testing: records calls at GET /_calls, answers subscription requests.
import http from 'node:http';
const calls = [];
let n = 0;
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/_calls') return res.end(JSON.stringify(calls));
    calls.push({ method: req.method, url: req.url, json: body ? JSON.parse(body) : {} });
    if (req.method === 'POST' && req.url === '/v1/plans') return res.end(JSON.stringify({ id: `plan_demo_${JSON.parse(body).item.amount}` }));
    if (req.method === 'POST' && req.url === '/v1/subscriptions') return res.end(JSON.stringify({ id: `sub_demo_${++n}`, status: 'created' }));
    res.end(JSON.stringify({ id: req.url.split('/')[3], status: 'ok' }));
  });
}).listen(Number(process.env.MOCK_PORT || 18999), '127.0.0.1');
