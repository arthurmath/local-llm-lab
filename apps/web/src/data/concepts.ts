export interface Concept {
  term: string;
  text: string;
  link: { label: string; href: string };
}

export const CONCEPTS: readonly Concept[] = [
  {
    term: 'Lecture du prompt et génération',
    text: 'Deux régimes très différents. Le prompt est lu d’un bloc : tous ses tokens passent en parallèle, le GPU calcule à fond. La réponse sort token par token, et chaque token oblige à relire tous les poids : c’est la mémoire qui limite.',
    link: { label: 'Voir le TTFT et le débit d’une réponse', href: '#/discuter' },
  },
  {
    term: 'TTFT',
    text: 'Temps jusqu’au premier token : file d’attente, plus lecture du prompt. C’est ce que l’utilisateur ressent comme de la réactivité.',
    link: { label: 'Comparer un prompt neuf et un prompt déjà lu', href: '#/comparer/cache-prefixe' },
  },
  {
    term: 'Débit théorique',
    text: 'Bande passante mémoire divisée par les octets lus à chaque token. Ton Mac lit 153 Go/s et Ministral en 4 bits en pèse environ 7 : 21 tokens/s au mieux, quel que soit le logiciel.',
    link: { label: 'Comparer dense et mélange d’experts', href: '#/comparer/dense-moe' },
  },
  {
    term: 'Latence p95',
    text: '95 % des réponses sont plus rapides que cette valeur. La moyenne cache les mauvais moments, le p95 les montre. Il n’a de sens qu’avec beaucoup de mesures.',
    link: { label: 'La voir grimper avec la charge', href: '#/charge' },
  },
  {
    term: 'Batching continu',
    text: 'vLLM traite toutes les requêtes dans le même passage : les poids sont lus une fois et servent à tout le monde. Une requête finie laisse aussitôt sa place. Ollama fonctionne avec un nombre fixe de places, les autres attendent.',
    link: { label: 'Envoyer 32 requêtes', href: '#/charge' },
  },
  {
    term: 'KV cache',
    text: 'Pour chaque token déjà vu, le modèle garde des clés et des valeurs afin de ne pas tout relire. Ce cache grossit avec la conversation : c’est lui qui limite le nombre d’utilisateurs.',
    link: { label: 'Calculer combien tiennent en mémoire', href: '#/memoire' },
  },
  {
    term: 'Quantiser le KV cache',
    text: 'Passer de 16 à 4 bits divise son poids par 3,6. Ollama sait le faire, vLLM sur Mac pas encore dans cette app.',
    link: { label: 'Mesurer la mémoire gagnée', href: '#/comparer/kv-quantise' },
  },
  {
    term: 'Budget de réflexion',
    text: 'Un modèle qui réfléchit écrit un brouillon avant de répondre. L’app coupe ce brouillon au budget choisi et demande la conclusion : tu paies le temps que tu veux.',
    link: { label: 'Voir la différence sur une question piège', href: '#/comparer/reflexion' },
  },
];
