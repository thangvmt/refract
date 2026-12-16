import { Suspense } from "react";
import { RefractApp } from "@/components/RefractApp";
import { trySignProofPayload } from "@/lib/proof-store";
import { runSnapshotReplay } from "@/lib/snapshots";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialScenarioId = "binance_chr_all_spot_refuted" as const;
  const initialReceipt = runSnapshotReplay({
    snapshotId: initialScenarioId,
  });
  const initialProofSignature = trySignProofPayload({
    kind: "CLAIM",
    receipt: initialReceipt,
  });

  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-7xl px-6 py-12 font-mono text-xs text-zinc-400">
          Loading Refract Proof Engine...
        </main>
      }
    >
      <RefractApp
        initialReceipt={initialReceipt}
        initialScenarioId={initialScenarioId}
        initialProofSignature={initialProofSignature}
      />
    </Suspense>
  );
}
