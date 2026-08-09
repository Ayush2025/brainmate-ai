import { useState } from "react";
import { CosmosViewer } from "./CosmosViewer";
import { LabSelector } from "./LabSelector";
import { MoleculeLabViewer } from "./MoleculeLabViewer";
import { MyPhysicsLabViewer } from "./MyPhysicsLabViewer";

interface ARManagerProps {
  tutorId?: number;
  tutorName?: string;
  subject?: string;
  onClose: () => void;
}

/** Opens the physics lab directly; no separate marketing or documentation screen. */
export function ARManager({ onClose }: ARManagerProps) {
  const [section, setSection] = useState<"home" | "physics" | "chemistry" | "cosmos">("home");

  if (section === "home") return <LabSelector onSelect={setSection} onClose={onClose} />;
  if (section === "physics") return <MyPhysicsLabViewer onSessionEnd={onClose} onOpenChemistry={() => setSection("chemistry")} onOpenCosmos={() => setSection("cosmos")} />;
  if (section === "chemistry") return <MoleculeLabViewer onSessionEnd={onClose} onOpenPhysics={() => setSection("physics")} onOpenCosmos={() => setSection("cosmos")} />;
  return <CosmosViewer onSessionEnd={onClose} onOpenPhysics={() => setSection("physics")} onOpenChemistry={() => setSection("chemistry")} />;
}
