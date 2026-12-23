import type { CpuCluster, Hardware } from '@lab/shared';
import { Info } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { formatGb, formatNumber, formatPercent, MISSING } from '../lib/format.ts';

const CLUSTER_LABELS: Record<string, string> = {
  Super: 'super',
  Performance: 'performance',
  Efficiency: 'à haute efficacité',
};

const BANDWIDTH_SOURCES: Record<Hardware['bandwidthSource'], string> = {
  apple: 'Valeur annoncée par Apple',
  env: 'Valeur fixée par LAB_BANDWIDTH_GB',
  fallback: 'Estimation : puce absente de la table',
};

export function MachineInfo({ hardware }: { hardware: Hardware }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const gpuRatio = hardware.gpuBudgetBytes / hardware.memoryBytes;
  // Apple compte la mémoire en Go binaires, le reste de l'app en Go décimaux.
  const soldGb = formatNumber(hardware.memoryBytes / 2 ** 30);

  return (
    <>
      <button
        type="button"
        className="machine"
        aria-haspopup="dialog"
        title="Voir les caractéristiques de cet ordinateur"
        onClick={() => dialog.current?.showModal()}
      >
        <Info aria-hidden="true" />
        Processeur
      </button>
      <dialog ref={dialog} className="log-dialog machine-dialog" aria-label={hardware.chip}>
        <header>
          <h2>{hardware.chip}</h2>
          <form method="dialog">
            <button type="submit" className="button">
              Fermer
            </button>
          </form>
        </header>
        <p>
          <strong>{soldGb} Go de mémoire unifiée</strong>, partagée entre le CPU et le GPU.{' '}
          <span>{formatNumber(hardware.gpuBudgetBytes / 1e9)} Go sont allouables au GPU</span>, limite
          recommandée par macOS. Il n’y a pas de VRAM séparée : les poids du modèle et le KV cache occupent
          cette même mémoire.
        </p>
        <span className="meter" aria-hidden="true">
          <span style={{ width: `${Math.min(1, gpuRatio) * 100}%` }} />
        </span>
        <dl>
          <Fact label="Mémoire totale" note={`${formatGb(hardware.memoryBytes)} en unités décimales`}>
            {soldGb} Go
          </Fact>
          <Fact label="Part du GPU" note={`${formatPercent(gpuRatio)} de la mémoire totale`}>
            {formatGb(hardware.gpuBudgetBytes)}
          </Fact>
          <Fact label="Bande passante mémoire" note={BANDWIDTH_SOURCES[hardware.bandwidthSource]}>
            {formatNumber(hardware.bandwidthBytesPerSecond / 1e9)} Go/s
          </Fact>
          <Fact label="CPU">{describeCpu(hardware.cpuClusters)}</Fact>
          <Fact label="GPU">{formatNumber(hardware.gpuCores)} cœurs</Fact>
          <Fact label="Modèle">{hardware.model ?? MISSING}</Fact>
          <Fact label="macOS">{hardware.osVersion ?? MISSING}</Fact>
        </dl>
        <p>
          La bande passante borne la vitesse de génération : pour chaque token, le GPU relit les poids actifs
          du modèle.
        </p>
      </dialog>
    </>
  );
}

function Fact({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="num">
        {children}
        {note ? <small>{note}</small> : null}
      </dd>
    </div>
  );
}

function describeCpu(clusters: CpuCluster[] | null): string {
  // Un serveur pas encore redémarré n'envoie pas ce champ : il ne doit pas faire tomber la page.
  if (!clusters) return MISSING;
  const total = clusters.reduce((sum, { cores }) => sum + cores, 0);
  const detail = clusters.map(({ name, cores }) => `${cores} ${CLUSTER_LABELS[name] ?? name}`).join(', ');
  return `${total} cœurs : ${detail}`;
}
