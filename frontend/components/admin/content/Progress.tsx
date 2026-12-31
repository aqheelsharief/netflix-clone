export default function Progress({ percent }: { percent: number }) {
  return (
    <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="h-2 overflow-hidden rounded bg-white/10"><div className="h-full bg-red-600 transition-all" style={{ width: `${percent}%` }} /></div>
      {/* 100 % sent is not saved yet: the server is still checking the file */}
      <p className="mt-1 text-xs text-white/60">{percent >= 100 ? "Processing…" : `Uploading ${percent}%`}</p>
    </div>
  );
}
