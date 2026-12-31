export default function Poster({ src }: { src: string }) {
  if (!src) return <span className="block h-14 w-10 shrink-0 rounded bg-white/10" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={40} height={56} loading="lazy" className="h-14 w-10 shrink-0 rounded object-cover" />;
}
