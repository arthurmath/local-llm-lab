import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

/** react-markdown n'interprète pas le HTML brut : une réponse du modèle ne peut pas injecter de script. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          // Charger une image distante préviendrait un serveur tiers : tout doit rester local.
          img: ({ alt }) => <em>[image : {alt}]</em>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
