import { formatTime } from "@/components/VideoPlayer";

export default function ResumeToast({ positionSec, onStartOver }: { positionSec: number; onStartOver: () => void }) {
  return (
    <div
      role="status"
      className="absolute bottom-28 left-4 md:left-8 z-20 flex items-center gap-3 rounded-md bg-black/85 border border-white/10 px-4 py-2 text-sm text-white"
    >
      <span>Resumed from {formatTime(positionSec)}</span>
      <button className="font-bold underline underline-offset-2 hover:text-white/80" onClick={onStartOver}>
        Start over
      </button>
    </div>
  );
}
