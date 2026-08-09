import { Atom, FlaskConical, Orbit } from "lucide-react";

type Lab = "physics" | "chemistry" | "cosmos";

interface LabSelectorProps {
  onSelect: (lab: Lab) => void;
  onClose: () => void;
}

const labs = [
  { id: "physics" as const, title: "Physics Lab", subtitle: "Motion, forces, energy & waves", icon: FlaskConical, accent: "border-indigo-400/40 hover:border-indigo-300 hover:bg-indigo-500/15", iconColor: "bg-indigo-500/20 text-indigo-200", tag: "50 experiments" },
  { id: "chemistry" as const, title: "Chemistry Lab", subtitle: "Interactive 3D molecules & biomolecules", icon: Atom, accent: "border-emerald-400/40 hover:border-emerald-300 hover:bg-emerald-500/15", iconColor: "bg-emerald-500/20 text-emerald-200", tag: "3D structures" },
  { id: "cosmos" as const, title: "Universe Lab", subtitle: "Solar system, spacecraft & celestial events", icon: Orbit, accent: "border-sky-400/40 hover:border-sky-300 hover:bg-sky-500/15", iconColor: "bg-sky-500/20 text-sky-200", tag: "NASA Eyes" },
];

export function LabSelector({ onSelect, onClose }: LabSelectorProps) {
  return (
    <main className="simulation-page min-h-screen bg-slate-950 px-3 py-3 sm:px-5 sm:py-5">
      <section className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-6xl flex-col rounded-2xl border border-slate-700 bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 px-5 py-10 shadow-2xl sm:min-h-[calc(100vh-2.5rem)] sm:px-10 sm:py-14">
        <div className="mx-auto max-w-2xl text-center"><p className="text-xs font-medium uppercase tracking-[0.2em] text-indigo-300">Simulation Lab</p><h1 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">Choose your lab</h1><p className="mt-3 text-slate-300">Pick a flashcard to explore its interactive experiments.</p></div>
        <div className="mx-auto mt-10 grid w-full max-w-5xl gap-5 md:grid-cols-3">
          {labs.map(({ id, title, subtitle, icon: Icon, accent, iconColor, tag }) => <button key={id} onClick={() => onSelect(id)} className={`group min-h-72 rounded-2xl border bg-slate-900/80 p-6 text-left shadow-lg transition duration-200 hover:-translate-y-1 hover:shadow-xl ${accent}`}>
            <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${iconColor}`}><Icon className="h-6 w-6" /></div>
            <p className="mt-9 text-xs font-medium uppercase tracking-wider text-slate-400">{tag}</p><h2 className="mt-2 text-2xl font-semibold text-white">{title}</h2><p className="mt-3 text-sm leading-6 text-slate-300">{subtitle}</p><p className="mt-7 text-sm font-medium text-white transition group-hover:translate-x-1">Open lab →</p>
          </button>)}
        </div>
        <button onClick={onClose} className="mx-auto mt-10 text-sm text-slate-400 transition hover:text-white">Back to dashboard</button>
      </section>
    </main>
  );
}
