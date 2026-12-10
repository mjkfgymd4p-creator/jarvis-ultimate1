/* eslint-disable @next/next/no-img-element */
export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  return <img src="/icons/icon.svg" alt="Jarvis" className={className} />;
}
