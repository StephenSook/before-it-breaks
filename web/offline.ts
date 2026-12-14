// On a first visit the worker must control this page before an on-demand download.
async function install() {
  if (!('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  const registration = workers.register('/sw.js', { updateViaCache: 'none' });
  if (workers.controller) {
    // A later visit can be offline. The existing worker still handles it.
    void registration.catch(() => {});
    return;
  }
  await registration;
  if (!workers.controller) {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(reject, 4000);
      workers.addEventListener('controllerchange', () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
    });
  }
}

export const offline = install().catch(() => {
  document.querySelector('footer')?.append(' Offline use is unavailable.');
});
