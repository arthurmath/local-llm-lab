import { mkdir, readdir, readFile, rm, stat, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function defaultHfCacheDir(): string {
  return (
    process.env.HF_HUB_CACHE ?? join(process.env.HF_HOME ?? join(homedir(), '.cache', 'huggingface'), 'hub')
  );
}

/** Dossier local d'un modèle déjà téléchargé, ou null. Un téléchargement incomplet compte comme absent. */
export async function findSnapshot(cacheDir: string, repo: string): Promise<string | null> {
  const root = join(cacheDir, `models--${repo.replaceAll('/', '--')}`);
  let revision: string;
  try {
    revision = (await readFile(join(root, 'refs', 'main'), 'utf8')).trim();
  } catch {
    return null;
  }
  const snapshot = join(root, 'snapshots', revision);
  return (await weightShards(snapshot)).length > 0 ? snapshot : null;
}

/** `stat` suit les liens : un lien vers un blob pas encore téléchargé est donc écarté. */
async function weightShards(directory: string): Promise<string[]> {
  const names = await readdir(directory).catch(() => []);
  const shards = names.filter((name) => name.endsWith('.safetensors'));
  try {
    await Promise.all(shards.map((name) => stat(join(directory, name))));
    return shards;
  } catch {
    return [];
  }
}

/**
 * Certaines conversions MLX gardent l'index du modèle d'origine, qui cite des fichiers de poids absents,
 * et vLLM refuse alors de charger un modèle pourtant complet (cas de Ministral 3 14B 4 bits).
 * On lui présente une vue du dossier sans cet index : il lit alors directement les fichiers présents.
 */
export async function loadablePath(snapshot: string, viewsDir: string, viewName: string): Promise<string> {
  const indexName = 'model.safetensors.index.json';
  let index: { weight_map?: Record<string, string> };
  try {
    index = JSON.parse(await readFile(join(snapshot, indexName), 'utf8')) as typeof index;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return snapshot;
    throw error;
  }
  const shards = new Set(await weightShards(snapshot));
  if (Object.values(index.weight_map ?? {}).every((name) => shards.has(name))) return snapshot;

  const view = join(viewsDir, viewName);
  await rm(view, { recursive: true, force: true });
  await mkdir(view, { recursive: true });
  const names = (await readdir(snapshot)).filter((name) => name !== indexName);
  await Promise.all(names.map((name) => symlink(join(snapshot, name), join(view, name))));
  return view;
}
