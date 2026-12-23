# Local LLM Lab

Un banc d'essai pour apprendre l'IA locale : tu discutes avec un modèle qui tourne sur ta machine, tu changes un réglage, et tu vois tout de suite ce que ça change sur la vitesse, la mémoire et le texte.

```
Utilisateur → Application (React + Fastify) → vLLM ou Ollama → GPU
```

## Lancer

```bash
npm install
npm start
```

Puis ouvre http://localhost:4300. L'app démarre et arrête elle-même vLLM et Ollama, un seul à la fois. Elle ne touche pas à ton Ollama habituel (port 11434) : elle lance le sien sur le port 11436, avec les mêmes modèles.

Pour développer, `npm run dev` recharge à chaud sur http://localhost:5173.

## Modèles

| Modèle | Moteur | Particularité | Taille |
| --- | --- | --- | --- |
| [Ministral 3 14B](https://huggingface.co/mistralai/Ministral-3-14B-Instruct-2512) | vLLM et Ollama | Le même modèle sur les deux moteurs, pour comparer | 8,4 et 9,1 Go |
| [Qwen 3.5 9B](https://huggingface.co/Qwen/Qwen3.5-9B) | vLLM | Lit les images, réfléchit | 6,0 Go |
| [GLM-4.7-Flash](https://huggingface.co/zai-org/GLM-4.7-Flash) | Ollama | Mélange d'experts, réfléchit | 12,9 Go |

Installation depuis zéro (Mac Apple Silicon) :

```bash
brew install vllm-project/vllm-metal/vllm-metal
```

```bash
uvx --from huggingface_hub hf download mlx-community/Ministral-3-14B-Instruct-2512-4bit
```

```bash
uvx --from huggingface_hub hf download mlx-community/Qwen3.5-9B-MLX-4bit
```

```bash
ollama pull ministral-3:14b
```

```bash
ollama pull hf.co/unsloth/GLM-4.7-Flash-GGUF:UD-IQ3_XXS
```

## Pages

- **Discuter** : débit réel et théorique, TTFT, p95, niveau de réflexion, échantillonnage, et les candidats entre lesquels le modèle a hésité.
- **Comparer** : six expériences, deux réglages côte à côte. Un essai de référence s'affiche par défaut, puis ton dernier essai, gardé dans le navigateur.
- **Charge** : 1, 4, 16 puis 32 requêtes simultanées de n tokens.
- **Mémoire** : combien de conversations tiennent en même temps.
- **Modèles** : les fiches.
- **Concepts** : température, top-p, quantisation, à manipuler sans attendre le GPU.

## Les deux calculs à retenir

**Combien de conversations tiennent en mémoire ?**

```
Mémoire × 0,9 = paramètres × octets par paramètre
              + KV cache par token × tokens par conversation × conversations
              + mémoire de travail (0,5 à 1 Go)
```

Sur un Mac, « Mémoire » n'est pas la RAM totale, mais la part que macOS laisse au GPU : 19 Go sur un Mac de 24. Partir de 24 donnerait un résultat trop optimiste. La page Mémoire permet de basculer entre les deux.

**À quelle vitesse au mieux ?**

```
tokens/s = requêtes × bande passante / (poids actifs + requêtes × KV cache lu)
```

Pour chaque token, le GPU relit tous les poids actifs. C'est donc la bande passante mémoire qui limite, pas le calcul. À 16 ou 32 requêtes, les poids ne sont lus qu'une fois pour tout le lot : le plafond monte très haut et c'est le calcul qui devient limitant. L'écart entre réel et théorique grandit, c'est normal.

## Code

- `apps/server/src/services` : logique métier, sans dépendance à un moteur précis.
- `apps/server/src/infra` : adaptateurs vLLM, Ollama, système et fichiers.
- `apps/server/src/models` : un fichier par modèle, avec ses caractéristiques. C'est là qu'on en ajoute un.
- `apps/server/src/prompts` : les prompts, en markdown.
- `apps/web` : l'interface React.
- `packages/shared` : contrats d'API et calculs purs (capacité, statistiques, échantillonnage, quantisation).

## Vérifier

```bash
npm run typecheck && npm run lint && npm test
```

```bash
npm run test:e2e
```

Les tests n'ont besoin ni du GPU ni des modèles : ils utilisent des moteurs simulés et des réponses enregistrées. Pour voir l'interface dans ce mode : `LAB_SIMULATED=1 npm start`.

Pour mesurer à nouveau les essais de référence de Comparer (après avoir modifié une expérience, par exemple), avec l'app lancée sur les vrais moteurs :

```bash
npm run record:comparisons
```

## Réglages par variables d'environnement

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `LAB_PORT` | Port de l'app | 4300 |
| `LAB_VLLM_PORT`, `LAB_OLLAMA_PORT` | Ports des moteurs | 8011, 11436 |
| `LAB_VLLM_COMMAND`, `LAB_OLLAMA_COMMAND` | Chemin des exécutables | `vllm`, `ollama` |
| `LAB_BANDWIDTH_GB` | Bande passante mémoire, pour une puce que l'app ne connaît pas | détectée |
| `LAB_SIMULATED` | `1` pour des moteurs factices | 0 |

## Limites connues

- Ministral 3 lit les images avec Ollama, pas avec vLLM : la version Mac de vLLM ne charge que sa partie texte.
- Ollama réserve au moins 2048 tokens par place aux modèles qui lisent des images. Avec Ministral, 32 places prendraient 20,8 Go : l'app refuse de les lancer sur un Mac de 24 Go.
- Le KV cache de vLLM est réservé au démarrage. Au-delà de 1,5 Go avec Ministral, un Mac de 24 Go commence à utiliser le disque et tout ralentit.



Todo : 

Débit théorique vLLM vs Ollama pourquoi différent ? Comment est il calculé ? Ou est il donné dans les model cards ? 	21,1 tok/s	19,5 tok/s
Dans Comparer, quand on switch d'onglet, l'app efface tous les résultats qu'on a eu, garde les en mémoire. Voire comme pour Charge, fait un run et garde dans l'app les résultats de ce run. 
Dans la sidebar à droite, indique le nombre de tokens du system prompt.  
Dans Charge, par défaut, sélectionne (et donc affiche) les run ollama ET vLLM.  
Dans Mémoire, graphique "26 conversations de 2 000 tokens en même temps", met Tavail entre KV Cache et Reste
Quelle est la quantification de GLM ? 
Quel serait le meilleur modèle (intelligence, récence) que je pourrait faire tourner en local pour une conversation ? avec images. 
Application pour l'inférence locale (Apple M5) : Mistral, Qwen et GLM, sur moteurs vLLM et Ollama. 



