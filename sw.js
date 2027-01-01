'use strict';

/**
 * Service Worker untuk JadwalKITA
 * Strategi: Network-First untuk aset aplikasi lokal agar pembaruan langsung tampil saat online,
 * dengan cadangan cache saat offline. Permintaan Firebase & Google API selalu dilewati agar data
 * cloud dan autentikasi tetap akurat (fresh).
 */

const CACHE_NAME = 'jadwalkita-app-shell-v1';

// Daftar file inti yang dicache secara aman (tanpa menggagalkan instalasi jika file PNG belum diunggah)
const APP_SHELL_FILES = [
    './',
    './index.html',
    './manifest.json',
    './icon.svg'
];

// Host eksternal yang tidak boleh dicache agar sinkronisasi Firebase & login selalu normal
const BYPASS_HOSTS = [
    'firebase',
    'firebaseapp.com',
    'firebaseio.com',
    'firestore.googleapis.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'googleapis.com',
    'gstatic.com'
];

/**
 * Menentukan apakah URL harus dilewati dari caching Service Worker.
 */
function shouldBypassCache(urlObj) {
    if (!urlObj || (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:')) {
        return true;
    }
    const host = urlObj.hostname.toLowerCase();
    return BYPASS_HOSTS.some((blocked) => host === blocked || host.includes(blocked));
}

// Tahap instalasi: simpan kerangka aplikasi & langsung aktifkan worker terbaru
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => Promise.allSettled(
                APP_SHELL_FILES.map((fileUrl) => cache.add(fileUrl).catch(() => {}))
            ))
            .catch(() => {})
            .finally(() => self.skipWaiting())
    );
});

// Tahap aktivasi: bersihkan cache versi lama & ambil alih kontrol klien yang terbuka
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => Promise.all(
                cacheNames
                    .filter((name) => name !== CACHE_NAME)
                    .map((oldName) => caches.delete(oldName))
            ))
            .catch(() => {})
            .finally(() => self.clients.claim())
    );
});

// Tahap fetch: Network-First untuk halaman/aset same-origin, lewati seluruh API Firebase
self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (!request || request.method !== 'GET') return;

    let urlObj;
    try {
        urlObj = new URL(request.url);
    } catch (err) {
        return;
    }

    // Lewati API Firebase / Google & origin lain yang berisiko menyimpan respon usang
    if (shouldBypassCache(urlObj)) return;

    // Hanya kelola navigasi halaman dan file dari origin aplikasi sendiri
    const isSameOrigin = urlObj.origin === self.location.origin;
    if (!isSameOrigin && request.mode !== 'navigate') return;

    event.respondWith(
        fetch(request)
            .then((networkResponse) => {
                // Simpan salinan segar jika respon valid dari server
                if (networkResponse && networkResponse.ok && isSameOrigin) {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME)
                        .then((cache) => cache.put(request, responseClone))
                        .catch(() => {});
                }
                return networkResponse;
            })
            .catch(async () => {
                // Jika koneksi terputus, gunakan cache file terkait atau fallback ke index.html
                const cached = await caches.match(request);
                if (cached) return cached;
                if (request.mode === 'navigate') {
                    const shellFallback = await caches.match('./index.html');
                    if (shellFallback) return shellFallback;
                }
                return Response.error();
            })
    );
});

// Fokuskan atau buka jendela JadwalKITA saat notifikasi pengingat diketuk
self.addEventListener('notificationclick', (event) => {
    if (event.notification) {
        event.notification.close();
    }
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true })
            .then((clientList) => {
                for (const client of clientList) {
                    if ('focus' in client) {
                        return client.focus();
                    }
                }
                if (self.clients.openWindow) {
                    return self.clients.openWindow('./index.html');
                }
                return null;
            })
            .catch(() => null)
    );
});