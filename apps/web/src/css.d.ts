import 'react';

declare module 'react' {
  // Un Record ne peut pas étendre une interface existante : la signature d'index est ici la seule option.
  // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
  interface CSSProperties {
    [name: `--${string}`]: string | number | undefined;
  }
}
