import { useState } from "react";
import { ArrowLeft, Globe2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface CosmosViewerProps {
  onSessionEnd: () => void;
  onOpenPhysics: () => void;
  onOpenChemistry: () => void;
}

export function CosmosViewer({ onSessionEnd, onOpenPhysics, onOpenChemistry }: CosmosViewerProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [frameKey, setFrameKey] = useState(0);
  const reload = () => { setIsLoading(true); setFrameKey((key) => key + 1); };

  return (
    <main className="simulation-page min-h-screen bg-slate-950 px-3 py-3 sm:px-5 sm:py-5">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:min-h-[calc(100vh-2.5rem)]">
        <header className="flex flex-col gap-3 border-b border-slate-700 bg-gradient-to-r from-slate-950 via-sky-950 to-slate-950 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/30"><Globe2 className="h-5 w-5" /></div><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-sky-300">Simulation Lab</p><h1 className="text-lg font-semibold text-white">Cosmos & Universe</h1></div></div>
          <div className="flex items-center gap-2"><Button variant="ghost" size="sm" onClick={onOpenPhysics} className="text-slate-200 hover:bg-white/10 hover:text-white">Physics</Button><Button variant="ghost" size="sm" onClick={onOpenChemistry} className="text-slate-200 hover:bg-white/10 hover:text-white">Chemistry</Button><Button variant="ghost" size="sm" onClick={reload} className="text-slate-200 hover:bg-white/10 hover:text-white"><RefreshCw className="mr-2 h-4 w-4" />Reload</Button><Button variant="outline" size="sm" onClick={onSessionEnd} className="border-slate-600 bg-slate-800 text-white hover:bg-slate-700 hover:text-white"><ArrowLeft className="mr-2 h-4 w-4" />Back to dashboard</Button></div>
        </header>
        <div className="border-b border-slate-700 bg-slate-800/70 px-4 py-3 text-sm text-slate-300 sm:px-6">NASA Eyes: explore planets, moons, spacecraft trajectories, and celestial events in real time.</div>
        <section className="relative min-h-[74vh] flex-1 bg-slate-950">
          {isLoading && <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950 text-white"><Loader2 className="h-7 w-7 animate-spin text-sky-300" /><p className="font-medium">Launching NASA Eyes…</p></div>}
          <iframe key={frameKey} src="https://eyes.nasa.gov/apps/solar-system/#/home?embed=true&controls=false&ui=minimal" title="NASA Eyes on the Solar System" className="h-full min-h-[74vh] w-full border-0" onLoad={() => setIsLoading(false)} allow="fullscreen; autoplay" />
        </section>
      </div>
    </main>
  );
}
