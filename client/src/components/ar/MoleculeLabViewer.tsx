import { useMemo, useState } from "react";
import { ArrowLeft, Atom, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MoleculeLabViewerProps {
  onSessionEnd: () => void;
  onOpenPhysics: () => void;
  onOpenCosmos: () => void;
}

const structures = [
  { name: "Aspirin", source: "cid=2244", kind: "compound" },
  { name: "Caffeine", source: "cid=2519", kind: "compound" },
  { name: "Ethanol", source: "cid=702", kind: "compound" },
  { name: "Glucose", source: "cid=5793", kind: "compound" },
  { name: "Acetaminophen", source: "cid=1983", kind: "compound" },
  { name: "Ibuprofen", source: "cid=3672", kind: "compound" },
  { name: "Penicillin G", source: "cid=5904", kind: "compound" },
  { name: "Benzene", source: "url=https://3dmol.org/tests/test_structs/benzene.sdf&type=sdf", kind: "compound" },
  { name: "Green Fluorescent Protein", source: "pdb=4KW4", kind: "protein" },
  { name: "Hemoglobin", source: "pdb=1A3N", kind: "protein" },
  { name: "DNA Double Helix", source: "pdb=1BNA", kind: "protein" },
  { name: "Lysozyme", source: "pdb=1LYZ", kind: "protein" },
] as const;

const styles = ["stick", "sphere", "line", "cartoon", "surface"] as const;

export function MoleculeLabViewer({ onSessionEnd, onOpenPhysics, onOpenCosmos }: MoleculeLabViewerProps) {
  const [selected, setSelected] = useState<(typeof structures)[number] | null>(null);
  const [style, setStyle] = useState<(typeof styles)[number]>("stick");
  const [isLoading, setIsLoading] = useState(true);
  const [frameKey, setFrameKey] = useState(0);

  const viewerUrl = useMemo(() => {
    if (!selected) return "";
    const structureStyle = style === "surface" ? "stick&surface=opacity:0.75" : style;
    return `https://3dmol.org/viewer.html?${selected.source}&style=${structureStyle}`;
  }, [selected, style]);

  const openStructure = (structure: (typeof structures)[number]) => {
    setSelected(structure);
    setIsLoading(true);
    setFrameKey((key) => key + 1);
  };

  return (
    <main className="simulation-page min-h-screen bg-slate-950 px-3 py-3 sm:px-5 sm:py-5">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:min-h-[calc(100vh-2.5rem)]">
        <header className="flex flex-col gap-3 border-b border-slate-700 bg-gradient-to-r from-slate-900 via-emerald-950 to-slate-900 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/30"><Atom className="h-5 w-5" /></div><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-emerald-300">Simulation Lab</p><h1 className="text-lg font-semibold text-white">Chemistry Explorer</h1></div></div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onOpenPhysics} className="text-slate-200 hover:bg-white/10 hover:text-white">Physics</Button>
            <Button variant="ghost" size="sm" onClick={onOpenCosmos} className="text-slate-200 hover:bg-white/10 hover:text-white">Cosmos</Button>
            {selected && <><Button variant="ghost" size="sm" onClick={() => setSelected(null)} className="text-slate-200 hover:bg-white/10 hover:text-white">All structures</Button><Button variant="ghost" size="sm" onClick={() => { setIsLoading(true); setFrameKey((key) => key + 1); }} className="text-slate-200 hover:bg-white/10 hover:text-white"><RefreshCw className="mr-2 h-4 w-4" />Reload</Button></>}
            <Button variant="outline" size="sm" onClick={onSessionEnd} className="border-slate-600 bg-slate-800 text-white hover:bg-slate-700 hover:text-white"><ArrowLeft className="mr-2 h-4 w-4" />Back to dashboard</Button>
          </div>
        </header>
        {selected ? <>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 bg-slate-800/70 px-4 py-3 sm:px-6"><span className="mr-1 text-sm font-medium text-slate-200">{selected.name}</span>{styles.map((entry) => <Button key={entry} size="sm" variant={style === entry ? "default" : "ghost"} onClick={() => { setStyle(entry); setIsLoading(true); setFrameKey((key) => key + 1); }} className={style === entry ? "bg-emerald-600 hover:bg-emerald-500" : "text-slate-300 hover:bg-white/10 hover:text-white"}>{entry}</Button>)}</div>
          <section className="relative min-h-[680px] flex-1 overflow-hidden bg-slate-950">{isLoading && <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950 text-white"><Loader2 className="h-7 w-7 animate-spin text-emerald-300" /><p className="font-medium">Loading 3D structure…</p></div>}<iframe key={frameKey} src={viewerUrl} title={`${selected.name} 3D molecular structure`} className="h-[680px] w-full border-0" onLoad={() => setIsLoading(false)} allow="fullscreen" /></section>
        </> : <section className="flex-1 bg-slate-950 p-4 sm:p-6"><p className="mb-5 text-sm text-slate-300">Choose a molecule or biomolecule to explore in 3D.</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{structures.map((structure) => <button key={structure.name} onClick={() => openStructure(structure)} className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-4 text-left text-sm font-medium text-white transition hover:border-emerald-400 hover:bg-emerald-500/15"><span className="block">{structure.name}</span><span className="mt-1 block text-xs font-normal text-slate-400">{structure.kind === "protein" ? "Biomolecule" : "Molecule"}</span></button>)}</div></section>}
      </div>
    </main>
  );
}
