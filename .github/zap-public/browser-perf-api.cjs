const { createServer } = require('node:http');
const { launchOffer, launchAvailability } = require('./browser-perf-public-fixture.json');

const responses = new Map([
  ['/api/public/launch-offer', launchOffer],
  ['/api/public/launch-availability', launchAvailability],
]);

createServer((request, response) => {
  const data = responses.get(request.url);
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET' || !data) {
    response.writeHead(404).end('{}');
    return;
  }
  response.end(JSON.stringify(data));
}).listen(3210, '127.0.0.1');
