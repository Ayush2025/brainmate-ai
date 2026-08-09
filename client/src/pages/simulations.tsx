import { ArrowLeft, Zap } from "lucide-react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { ARManager } from "@/components/ar/ARManager";

export default function SimulationsPage() {
  const [, navigate] = useLocation();

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/90 px-3 py-3 backdrop-blur sm:px-5">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <Link href="/">
            <Button variant="ghost" className="text-slate-200 hover:bg-slate-800 hover:text-white">
              <ArrowLeft className="mr-2 h-4 w-4" />
              <span className="hidden xs:inline">Dashboard</span>
            </Button>
          </Link>
          <div className="flex min-w-0 items-center gap-2 text-white">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20">
              <Zap className="h-5 w-5 text-indigo-300" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold sm:text-base">Interactive Simulations</div>
              <div className="hidden text-xs text-slate-400 sm:block">Physics · Chemistry · Universe</div>
            </div>
          </div>
          <Link href="/courses">
            <Button variant="outline" className="border-slate-700 bg-transparent text-slate-200 hover:bg-slate-800 hover:text-white">
              Courses
            </Button>
          </Link>
        </div>
      </div>

      <div className="min-h-[calc(100vh-65px)]">
        <ARManager onClose={() => navigate("/")} />
      </div>
    </div>
  );
}
