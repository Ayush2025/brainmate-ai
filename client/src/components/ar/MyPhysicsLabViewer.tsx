import { useState } from "react";
import { ArrowLeft, FlaskConical, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MyPhysicsLabViewerProps {
  onSessionEnd: () => void;
  onOpenChemistry?: () => void;
  onOpenCosmos?: () => void;
}

const simulationPaths = [
  ["Single Spring", "springs/single-spring-en.html"], ["Double Spring", "springs/double-spring-en.html"], ["Pendulum", "pendulum/pendulum-en.html"], ["Direction Field", "pendulum/direction-field-en.html"], ["Chaotic Pendulum", "pendulum/chaotic-pendulum-en.html"], ["Two Chaotic Pendulums", "pendulum/compare-pendulum-en.html"], ["Moveable Pendulum", "pendulum/moveable-pendulum-en.html"], ["Double Pendulum", "pendulum/double-pendulum-en.html"], ["Moveable Double Pendulum", "pendulum/moveable-double-pendulum-en.html"], ["Inverted Vibrating Pendulum", "pendulum/inverted-pendulum-en.html"], ["Inverted Double Pendulum", "pendulum/inverted-double-pendulum-en.html"], ["2D Spring", "springs/2d-spring-en.html"], ["Double 2D Spring", "springs/double-2d-spring-en.html"], ["Colliding Blocks", "springs/collide-blocks-en.html"], ["Cart + Pendulum", "pendulum/cart-pendulum-en.html"], ["Dangling Stick", "springs/dangle-stick-en.html"], ["Rigid Body Forces", "engine2D/rigid-body-en.html"], ["Rigid Body Collisions", "engine2D/collision-en.html"], ["Rigid Body Contact Forces", "engine2D/contact-en.html"], ["Roller Coaster", "roller/roller-single-en.html"], ["Roller Coaster with Spring", "roller/roller-spring-en.html"], ["Roller Coaster with Two Balls", "roller/roller-double-en.html"], ["Roller Coaster with Flight", "roller/roller-flight-en.html"], ["Rigid Body Roller Coaster", "roller/rigid-body-roller-en.html"], ["Brachistochrone", "roller/brachistochrone-en.html"], ["Billiards", "engine2D/billiards-en.html"], ["Hanging Chain", "engine2D/chain-en.html"], ["Newton's Cradle", "engine2D/newtons-cradle-en.html"], ["Do Nothing Grinder", "engine2D/do-nothing-en.html"], ["Pendulum Clock", "engine2D/pendulum-clock-en.html"], ["Car Suspension", "engine2D/car-suspension-en.html"], ["Double Pendulum with Physics Engine", "engine2D/double-pendulum2-en.html"], ["Cart + Pendulum with Physics Engine", "engine2D/cart-pendulum-en.html"], ["Mars Moon", "engine2D/mars-moon-en.html"], ["Curved Objects", "engine2D/curved-objects-en.html"], ["Pile", "engine2D/pile-en.html"], ["Pile Attract", "engine2D/pile-attract-en.html"], ["Polygon Shapes", "engine2D/shapes-en.html"], ["String", "pde/string-en.html"], ["Rigid Double Pendulum", "pendulum/rigid-double-pendulum-en.html"], ["Compare Double Pendulums", "pendulum/compare-double-pendulum-en.html"], ["Molecule 2", "springs/molecule2-en.html"], ["Molecule 3", "springs/molecule3-en.html"], ["Molecule 4", "springs/molecule4-en.html"], ["Molecule 5", "springs/molecule5-en.html"], ["Molecule 6", "springs/molecule6-en.html"], ["Chain Of Springs", "springs/chain-of-springs-en.html"], ["Collide Springs", "springs/collide-spring-en.html"], ["Reaction Force Pendulum", "pendulum/reaction-pendulum-en.html"], ["Mutual Attraction", "engine2D/mutual-attract-en.html"],
] as const;

const simulations = simulationPaths.map(([label, path]) => ({
  id: path.replace(/[^a-z0-9]/gi, "-"),
  label,
  url: `https://www.myphysicslab.com/${path}`,
}));

/** A native application shell around the MyPhysicsLab interactive simulations. */
export function MyPhysicsLabViewer({ onSessionEnd, onOpenChemistry, onOpenCosmos }: MyPhysicsLabViewerProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [frameKey, setFrameKey] = useState(0);
  const [selectedSimulation, setSelectedSimulation] = useState<(typeof simulations)[number] | null>(null);

  const reloadLab = () => {
    if (!selectedSimulation) return;
    setIsLoading(true);
    setFrameKey((key) => key + 1);
  };

  const selectSimulation = (simulation: (typeof simulations)[number]) => {
    setIsLoading(true);
    setSelectedSimulation(simulation);
    setFrameKey((key) => key + 1);
  };

  return (
    <main className="simulation-page min-h-screen bg-slate-950 px-3 py-3 sm:px-5 sm:py-5">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:min-h-[calc(100vh-2.5rem)]">
        <header className="flex flex-col gap-3 border-b border-slate-700 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/30">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-indigo-300">Simulation Lab</p>
              <h1 className="text-lg font-semibold text-white">Physics Explorer</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onOpenChemistry && <Button variant="ghost" size="sm" onClick={onOpenChemistry} className="text-slate-200 hover:bg-white/10 hover:text-white">Chemistry</Button>}
            {onOpenCosmos && <Button variant="ghost" size="sm" onClick={onOpenCosmos} className="text-slate-200 hover:bg-white/10 hover:text-white">Cosmos</Button>}
            {selectedSimulation && <>
              <Button variant="ghost" size="sm" onClick={() => setSelectedSimulation(null)} className="text-slate-200 hover:bg-white/10 hover:text-white">All simulations</Button>
              <Button variant="ghost" size="sm" onClick={reloadLab} className="text-slate-200 hover:bg-white/10 hover:text-white"><RefreshCw className="mr-2 h-4 w-4" />Reload</Button>
            </>}
            <Button variant="outline" size="sm" onClick={onSessionEnd} className="border-slate-600 bg-slate-800 text-white hover:bg-slate-700 hover:text-white">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to dashboard
            </Button>
          </div>
        </header>

        {selectedSimulation ? <section className="relative min-h-[680px] flex-1 overflow-hidden bg-white">
          {isLoading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950 text-white">
              <Loader2 className="h-7 w-7 animate-spin text-indigo-300" />
              <div className="text-center">
                <p className="font-medium">Preparing your physics lab</p>
                <p className="mt-1 text-sm text-slate-400">Loading interactive experiments…</p>
              </div>
            </div>
          )}
          <iframe
            key={frameKey}
            src={selectedSimulation.url}
            title={`${selectedSimulation.label} interactive physics simulation`}
            className="h-[680px] w-full border-0"
            onLoad={() => setIsLoading(false)}
            allow="fullscreen"
            scrolling="no"
          />
        </section> : <section className="flex-1 bg-slate-950 p-4 sm:p-6">
          <p className="mb-5 text-sm text-slate-300">Choose an interactive physics simulation to begin.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {simulations.map((simulation) => <button key={simulation.id} onClick={() => selectSimulation(simulation)} className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-4 text-left text-sm font-medium text-white transition hover:border-indigo-400 hover:bg-indigo-500/15">{simulation.label}</button>)}
          </div>
        </section>}
      </div>
    </main>
  );
}
