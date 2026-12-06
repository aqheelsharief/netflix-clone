"use client";

export type MessageAction = { label: string; onClick: () => void; primary?: boolean };

/** Full-screen notice for the player pages (not found, restricted, cannot play). Same look as the movie watch page. */
export default function FullScreenMessage({ title, hint, actions }: { title: string; hint?: string; actions?: MessageAction[] }) {
  return (
    <div className="min-h-screen bg-black flex items-center justify-center px-4">
      <div className="text-center max-w-md" role="alert">
        <p className="text-white text-xl mb-2">{title}</p>
        {hint && <p className="text-white/60 mb-4">{hint}</p>}
        <div className="flex justify-center gap-4 mt-4">
          {actions?.map((a) => (
            <button
              key={a.label}
              onClick={a.onClick}
              className={
                a.primary
                  ? "bg-white text-black font-bold px-6 py-2 rounded-md hover:bg-white/80 transition-colors"
                  : "text-red-500 hover:text-red-400 transition-colors font-medium"
              }
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
