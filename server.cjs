'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const PORT = Number(process.env.PORT || 8080);
const DIST_DIR = path.resolve(__dirname, process.env.DIST_DIR || 'dist');
const BACKEND_URL = new URL(process.env.BACKEND_URL || 'http://192.0.2.171:8080');
const BACKEND_TRANSPORT = BACKEND_URL.protocol === 'https:' ? https : http;
const PROXY_TIMEOUT_MS = Number(process.env.PROXY_TIMEOUT_MS || 180_000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function isApiRequest(requestUrl) {
  return requestUrl === '/api' || requestUrl.startsWith('/api/');
}

function backendRequestOptions(request, extraHeaders = {}) {
  // 浏览器的 Origin/Referer 属于前端访问地址。
  // 反向代理转发到后端时继续携带它们，可能触发后端 CORS 校验，导致登录请求被拒绝。
  const forwardedHeaders = { ...request.headers };
  delete forwardedHeaders.origin;
  delete forwardedHeaders.referer;

  return {
    protocol: BACKEND_URL.protocol,
    hostname: BACKEND_URL.hostname,
    port: BACKEND_URL.port || (BACKEND_URL.protocol === 'https:' ? 443 : 80),
    method: request.method,
    path: request.url,
    headers: {
      ...forwardedHeaders,
      host: BACKEND_URL.host,
      ...extraHeaders,
    },
  };
}

function proxyApiRequest(request, response) {
  let upstreamResponse;
  const cancelUpstream = () => {
    upstreamResponse?.destroy();
    proxyRequest.destroy();
  };
  const proxyRequest = BACKEND_TRANSPORT.request(backendRequestOptions(request), (proxyResponse) => {
    upstreamResponse = proxyResponse;
    proxyResponse.on('error', () => {
      response.destroy();
      cancelUpstream();
    });
    proxyResponse.on('aborted', () => {
      response.destroy();
      cancelUpstream();
    });
    if (response.destroyed) {
      cancelUpstream();
      return;
    }
    response.writeHead(proxyResponse.statusCode || 502, proxyResponse.headers);
    proxyResponse.pipe(response);
  });

  request.on('aborted', cancelUpstream);
  request.on('error', cancelUpstream);
  response.on('error', cancelUpstream);
  response.on('close', () => {
    if (!response.writableFinished) cancelUpstream();
  });
  proxyRequest.setTimeout(PROXY_TIMEOUT_MS, () => {
    proxyRequest.destroy(new Error('backend request timeout'));
  });
  proxyRequest.on('error', () => {
    if (response.destroyed) return;
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({
      code: 'BACKEND_UNAVAILABLE',
      message: '后端服务暂时不可用',
    }));
  });
  request.pipe(proxyRequest);
}

function proxyWebSocket(request, clientSocket, head) {
  let upstreamSocket;
  const closePair = () => {
    upstreamSocket?.destroy();
    clientSocket.destroy();
    proxyRequest.destroy();
  };
  const proxyRequest = BACKEND_TRANSPORT.request(
    backendRequestOptions(request, {
      connection: 'Upgrade',
      upgrade: 'websocket',
    }),
  );

  clientSocket.on('error', closePair);
  clientSocket.on('close', closePair);
  proxyRequest.setTimeout(PROXY_TIMEOUT_MS, closePair);
  proxyRequest.on('upgrade', (proxyResponse, proxySocket, proxyHead) => {
    upstreamSocket = proxySocket;
    proxyRequest.setTimeout(0);
    proxySocket.on('error', closePair);
    proxySocket.on('close', closePair);
    if (clientSocket.destroyed) { closePair(); return; }
    let responseHead = 'HTTP/1.1 ' + (proxyResponse.statusCode || 101) + ' ' + (proxyResponse.statusMessage || 'Switching Protocols') + '\r\n';
    for (const [name, value] of Object.entries(proxyResponse.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) responseHead += name + ': ' + item + '\r\n';
      } else if (value !== undefined) {
        responseHead += name + ': ' + value + '\r\n';
      }
    }
    responseHead += '\r\n';
    clientSocket.write(responseHead);
    if (proxyHead.length) clientSocket.write(proxyHead);
    if (head.length) proxySocket.write(head);
    clientSocket.pipe(proxySocket);
    proxySocket.pipe(clientSocket);
  });

  proxyRequest.on('response', (proxyResponse) => {
    proxyResponse.on('error', closePair);
    proxyResponse.resume();
    clientSocket.end();
  });

  proxyRequest.on('error', closePair);

  proxyRequest.end();
}

function safeStaticPath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
  const filePath = path.resolve(DIST_DIR, relativePath);
  const distPrefix = DIST_DIR.endsWith(path.sep) ? DIST_DIR : DIST_DIR + path.sep;
  if (filePath !== DIST_DIR && !filePath.startsWith(distPrefix)) return null;
  return { pathname, filePath };
}

function serveStatic(request, response) {
  let resolved;
  try {
    resolved = safeStaticPath(request.url || '/');
  } catch {
    response.writeHead(400);
    response.end('Bad Request');
    return;
  }

  if (!resolved) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  const requestedPath = resolved.filePath;
  fs.stat(requestedPath, (statError, stat) => {
    const shouldFallback = statError || !stat.isFile();
    const filePath = shouldFallback && !path.extname(resolved.pathname)
      ? path.join(DIST_DIR, 'index.html')
      : requestedPath;

    fs.readFile(filePath, (readError, content) => {
      if (readError) {
        response.writeHead(readError.code === 'ENOENT' ? 404 : 500);
        response.end(readError.code === 'ENOENT' ? 'Not Found' : 'Internal Server Error');
        return;
      }

      const extension = path.extname(filePath).toLowerCase();
      response.writeHead(200, {
        'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
        'Cache-Control': extension === '.html' ? 'no-cache' : 'public, max-age=604800',
      });
      if (request.method !== 'HEAD') response.end(content);
      else response.end();
    });
  });
}

const server = http.createServer((request, response) => {
  if (request.url === '/healthz' || request.url.startsWith('/healthz?')) {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('ok\n');
    return;
  }

  if (isApiRequest(request.url || '')) {
    proxyApiRequest(request, response);
    return;
  }

  serveStatic(request, response);
});

server.on('upgrade', (request, socket, head) => {
  if (isApiRequest(request.url || '')) {
    proxyWebSocket(request, socket, head);
    return;
  }
  socket.destroy();
});

server.on('clientError', (_error, socket) => {
  socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Realtime dashboard server running on http://0.0.0.0:' + PORT);
  console.log('Static directory: ' + DIST_DIR);
  console.log('Backend proxy: ' + BACKEND_URL.origin);
});
