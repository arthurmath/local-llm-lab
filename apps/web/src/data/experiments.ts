import type { EngineSettings, Sampling, ThinkingLevel } from '@lab/shared';

export interface Variant {
  label: string;
  buildId: string;
  thinking: ThinkingLevel;
  settings?: Partial<EngineSettings>;
  sampling?: Partial<Sampling>;
}

export interface Experiment {
  id: string;
  title: string;
  /** Ce qu'il faut regarder pendant que ça tourne. */
  watch: string;
  /** Pourquoi c'est ainsi, affiché une fois l'expérience terminée. */
  lesson: string;
  prompt: string;
  /** Texte placé dans le prompt système, avec un identifiant neuf à chaque essai pour partir d'un cache vide. */
  document?: string;
  /** Plusieurs tirages du même prompt, pour voir la variabilité. */
  repeats?: number;
  a: Variant;
  b: Variant;
}

const OLLAMA_MINISTRAL = 'ministral-3-14b.ollama.q4_k_m';
const VLLM_MINISTRAL = 'ministral-3-14b.vllm.4bit';
const VLLM_QWEN = 'qwen3.5-9b.vllm.4bit';
const OLLAMA_GLM = 'glm-4.7-flash.ollama.ud-iq3_xxs';

const LIGHTHOUSE_LOG = Array.from(
  { length: 24 },
  (_, day) =>
    `Jour ${day + 1}. Vent de force ${(day * 5) % 9}, houle de ${((day * 7) % 40) / 10} mètres. ` +
    `Le gardien a allumé la lampe à ${18 + (day % 3)} heures et compté ${(day * 11) % 17} navires. ` +
    'Il a graissé le mécanisme, nettoyé la lentille et noté la pression du baromètre dans le registre.',
).join('\n');

export const EXPERIMENTS: readonly Experiment[] = [
  {
    id: 'moteurs',
    title: 'vLLM ou Ollama',
    watch:
      'Le même modèle, la même question, température 0. Compare le débit et le TTFT, puis les deux textes.',
    lesson:
      'Pour un seul utilisateur, les deux moteurs se valent : ils attendent la même mémoire. Les textes divergent un peu car les poids sont quantisés différemment (GGUF Q4_K_M d’un côté, MLX 4 bits de l’autre). L’écart se creuse avec plusieurs requêtes : va voir la page Charge.',
    prompt: 'Explique en quatre phrases pourquoi le ciel est bleu.',
    a: {
      label: 'vLLM',
      buildId: VLLM_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 320 },
    },
    b: {
      label: 'Ollama',
      buildId: OLLAMA_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 320 },
    },
  },
  {
    id: 'temperature',
    title: 'Température 0 ou 1,5',
    watch: 'La même question est posée trois fois de chaque côté. Lequel se répète ?',
    lesson:
      'À 0, le modèle prend toujours le token le plus probable : trois réponses identiques. À 1,5, les probabilités s’aplatissent. Chaque token absurde reste rare, mais il y en a 130 000 : ensemble ils finissent par sortir, et le texte s’effondre. Règle min-p à 0,1 côté 1,5 et relance : il écarte ces tokens et le texte redevient lisible et varié. Top-p à 0,9 n’y suffit pas.',
    prompt:
      'Donne un nom original pour un café tenu par un astronome. Réponds par le nom et une courte phrase.',
    repeats: 3,
    a: {
      label: 'Température 0',
      buildId: VLLM_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 60 },
    },
    b: {
      label: 'Température 1,5',
      buildId: VLLM_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 1.5, maxTokens: 60 },
    },
  },
  {
    id: 'reflexion',
    title: 'Avec ou sans réflexion',
    watch: 'La bonne réponse est 655. Regarde qui la trouve, et combien de temps ça prend.',
    lesson:
      'Réfléchir, c’est générer un brouillon avant de répondre. Chaque token de brouillon coûte autant qu’un token de réponse : on échange du temps contre de la justesse. Sans brouillon, le modèle doit deviner le résultat d’un coup. Essaie aussi la réflexion courte : coupée à 128 tokens, elle s’arrête avant la fin du calcul et se trompe encore.',
    prompt: 'Combien font 17 × 24 + 13 × 19 ? Réponds seulement par le nombre.',
    a: {
      label: 'Sans réflexion',
      buildId: VLLM_QWEN,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 400 },
    },
    b: {
      label: 'Réflexion moyenne',
      buildId: VLLM_QWEN,
      thinking: 'medium',
      sampling: { temperature: 0, maxTokens: 1200 },
    },
  },
  {
    id: 'cache-prefixe',
    title: 'Prompt déjà lu ou non',
    watch: 'Le même long document est envoyé deux fois. Seul le TTFT doit changer.',
    lesson:
      'Avant de répondre, le modèle doit lire tout le prompt. vLLM garde le KV cache des débuts de prompt déjà vus : au second envoi, il saute cette lecture. C’est décisif pour un RAG ou un agent, qui renvoient sans cesse le même contexte.',
    prompt: 'Quel jour le gardien a-t-il compté le plus de navires ? Réponds en une phrase.',
    document: LIGHTHOUSE_LOG,
    a: {
      label: 'Premier envoi',
      buildId: VLLM_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 60 },
    },
    b: {
      label: 'Second envoi',
      buildId: VLLM_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 60 },
    },
  },
  {
    id: 'kv-quantise',
    title: 'KV cache en 16 ou 4 bits',
    watch: 'Le moteur redémarre entre les deux. Regarde la mémoire GPU, puis la qualité du texte.',
    lesson:
      'Le KV cache se quantise comme les poids. En 4 bits il pèse 3,6 fois moins : autant de conversations simultanées en plus. Le prix est une petite perte de précision, surtout sensible sur les longs contextes.',
    prompt: 'Résume en quatre phrases l’intérêt du KV cache dans un modèle de langage.',
    a: {
      label: 'KV cache f16',
      buildId: OLLAMA_MINISTRAL,
      thinking: 'off',
      settings: { kvCacheType: 'f16', contextTokens: 8192, maxParallel: 2 },
      sampling: { temperature: 0, maxTokens: 260 },
    },
    b: {
      label: 'KV cache q4_0',
      buildId: OLLAMA_MINISTRAL,
      thinking: 'off',
      settings: { kvCacheType: 'q4_0', contextTokens: 8192, maxParallel: 2 },
      sampling: { temperature: 0, maxTokens: 260 },
    },
  },
  {
    id: 'dense-moe',
    title: 'Dense ou mélange d’experts',
    watch: 'GLM a deux fois plus de paramètres que Ministral. Lequel va le plus vite ?',
    lesson:
      'La vitesse dépend des paramètres lus à chaque token, pas du total. GLM garde 30 milliards de paramètres en mémoire mais n’active que 4 experts sur 64 : 3,6 milliards lus par token, contre 12,8 pour Ministral. Il reste pourtant loin de son plafond : ce calcul ne compte que la lecture des poids, pas le travail pour choisir les experts et assembler leurs réponses.',
    prompt: 'Explique en cinq phrases ce qu’est un mélange d’experts.',
    a: {
      label: 'Ministral, dense',
      buildId: OLLAMA_MINISTRAL,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 320 },
    },
    b: {
      label: 'GLM, MoE',
      buildId: OLLAMA_GLM,
      thinking: 'off',
      sampling: { temperature: 0, maxTokens: 320 },
    },
  },
];
