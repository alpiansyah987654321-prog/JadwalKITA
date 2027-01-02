const CACHE_NAME = 'jadwalkita-app-shell-v2';
const SDK_CACHE_NAME = 'jadwalkita-sdk-v1';

// Daftar file inti yang dicache secara aman (tanpa menggagalkan instalasi jika salah satu file belum ada)
const APP_SHELL_FILES = [
    './',
    './index.html',
    './manifest.json',
    './icon.svg',
    './icon-192.png',
    './icon-512.png'
];

// Host API dinamis yang tidak boleh dicache agar login, token & sinkronisasi database selalu akurat
const BYPASS_HOSTS = [
    'firebaseapp.com',
    'firebaseio.com',
    'firestore.googleapis.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'accounts.google.com',
    'www.googleapis.com'
];

/**
 * Menentukan apakah request merupakan modul Firebase JS SDK berversi tetap (aman untuk cache offline).
 */
function isImmutableFirebaseSdk(urlObj) {
    return urlObj.hostname === 'www.gstatic.com' && urlObj.pathname.startsWith('/firebasejs/');
}

/**
 * Menentukan apakah URL harus dilewati dari caching Service Worker.
 */
function shouldBypassCache(urlObj) {
    if (!urlObj || (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:')) {
        return true;
    }
    if (isImmutableFirebaseSdk(urlObj)) {
        return false;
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
    const keepCaches = new Set([CACHE_NAME, SDK_CACHE_NAME]);
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => Promise.all(
                cacheNames
                    .filter((name) => !keepCaches.has(name))
                    .map((oldName) => caches.delete(oldName))
            ))
            .catch(() => {})
            .finally(() => self.clients.claim())
    );
});

// Izinkan aplikasi memicu aktivasi cepat saat ada pembaruan worker
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

// Tahap fetch: Cache-First untuk SDK Firebase berversi tetap, Network-First untuk aset aplikasi
self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (!request || request.method !== 'GET') return;

    let urlObj;
    try {
        urlObj = new URL(request.url);
    } catch (err) {
        return;
    }

    // Lewati seluruh API Firebase / Google OAuth agar sesi & data selalu akurat
    if (shouldBypassCache(urlObj)) return;

    // Cache-First untuk modul JS Firebase SDK berversi tetap agar tetap jalan offline setelah kunjungan pertama
    if (isImmutableFirebaseSdk(urlObj)) {
        event.respondWith(
            caches.open(SDK_CACHE_NAME).then(async (cache) => {
                const cached = await cache.match(request);
                if (cached) return cached;
                const networkResponse = await fetch(request);
                if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
                    cache.put(request, networkResponse.clone()).catch(() => {});
                }
                return networkResponse;
            }).catch(async () => (await caches.match(request)) || Response.error())
        );
        return;
    }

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