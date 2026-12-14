if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
    document.querySelector('footer')?.append(' Offline use is unavailable.');
  });
}
