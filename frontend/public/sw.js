// Minimal Powertech Billing Ledger Service Worker
// Enables native install prompt while keeping all API data live and bandwidth near zero.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Always let API routes hit live network directly without caching
  if (url.pathname.startsWith('/api/')) {
    return;
  }
  // Standard network passthrough
  return;
});
