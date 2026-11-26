export default function OfflineBanner() {
  return (
    <div
      role="status"
      className="absolute top-20 left-1/2 -translate-x-1/2 z-20 rounded-md bg-yellow-500/90 px-4 py-2 text-sm font-medium text-black"
    >
      You&apos;re offline. Progress will sync when you reconnect.
    </div>
  );
}
